import { createClient } from "@supabase/supabase-js";
import { pathToFileURL } from "node:url";
import { readBillPages } from "../src/services/archivePages.js";
import { normalizeProviderSession } from "../src/services/legisGa.js";
import { legisGaFetch } from "./lcRecheck.js";
import { createCommons, commonsMaster } from "./georgiaCommons.js";
import { matchGeorgiaSession, officialMaster, reconcileGeorgia, searchGeorgiaText } from "./georgiaMaster.js";

const minute = 60000;
const positive = id => Number.isSafeInteger(Number(id)) && Number(id)>0;
const isClosed = s => s.is_sine_die || s.is_prior || Number(s.year_end)<new Date().getUTCFullYear();
// The shared directory already contains the 2027–28 placeholder. Future
// sessions can be added on the first complete publication, never on a guess.
export function newGeorgiaSessions(registered,directory,year=new Date().getUTCFullYear()) {
  const discovered=[];
  for(const item of directory?.sessions || []) {
    const s=normalizeProviderSession(item);
    if(!s || s.end<year || s.start>year+1 || !s.label ||
      s.end!==s.start+(s.special?0:1) || (!s.special && s.start%2!==1)) continue;
    const id=9000000+s.id;
    const present=registered.some(r=>r.session_id===id || (r.year_start===s.start &&
      r.year_end===s.end && r.is_special===s.special));
    if(present) continue;
    const candidate=archiveSession({state:"GA",session_id:id,session_name:s.label,
      year_start:s.start,year_end:s.end,is_special:s.special});
    try {
      if(matchGeorgiaSession(candidate,directory)?.id===s.id) discovered.push(candidate);
    } catch { /* Conflicting special-session labels require an explicit binding. */ }
  }
  return discovered;
}
export function archiveSession(s) {
  if (s?.state !== "GA" || !positive(s.session_id) || !positive(s.year_start) || !positive(s.year_end))
    throw Error("Georgia session required");
  return {
    state:"GA",session_id:Number(s.session_id),session_name:s.session_name,
    year_start:Number(s.year_start),year_end:Number(s.year_end),
    is_special:!!(s.is_special ?? s.special),is_prior:!!(s.is_prior ?? s.prior),
    is_sine_die:!!(s.is_sine_die ?? s.sine_die), dataset_hash:s.dataset_hash ?? null,
    bill_count:Number(s.bill_count) || 0,last_synced_at:s.last_synced_at || null
  };
}

// Only the read-only shared legislative cache is eligible for the process
// cache. No caller-owned bills, workspace objects, clients or tokens are stored.
export async function readArchive(client, session) {
  const sid=session.session_id;
  const rows=await readBillPages((from,to,first)=>client.from("legislative_bill_cache")
    .select("state,session_id,id:bill_number,legiscan_id,payload",first?{count:"exact"}:{})
    .eq("state","GA").eq("session_id",sid).order("bill_number").range(from,to),"GA",sid);
  if (rows.length<session.bill_count) throw Error("Incomplete shared archive");
  return rows.map(({id,legiscan_id,payload})=>{
    if (!positive(legiscan_id) || (payload?.bill_number && payload.bill_number !== id))
      throw Error("Invalid bill archive");
    const url = /^https:\/\/www\.legis\.ga\.gov\/legislation\/\d+$/.test(payload?.url) ? payload.url : null;
    return {...payload, url, state:"GA",session_id:sid,bill_number:id,legiscan_id:String(legiscan_id)};
  });
}

export function createGeorgiaArchive({
  official=legisGaFetch, commons=createCommons(), load=readArchive, secondary=commonsMaster, now=Date.now
}={}) {
  const cache=new Map(), pending=new Map();
  let directory, directoryAt=0, directoryRequest;
  async function getDirectory() {
    if(directory && now()-directoryAt < 2*minute) return directory;
    if(!directoryRequest) directoryRequest=Promise.resolve(official("/committees/details/87")).then(result=>{
      if (!result?.sessions?.length) throw Error("Invalid Georgia directory");
      directory={sessions:result.sessions};
      directoryAt=now();
      return directory;
    }).finally(()=>{directoryRequest=null});
    return directoryRequest;
  }
  async function collect(session,client,previous) {
    const stored = previous?.records?.length ? previous.records : await load(client,session);
    let match;
    try {
      match=matchGeorgiaSession(session,await getDirectory());
      if(!match && !stored.length && !session.bill_count) {
        return {session,records:[],source:"georgia",reason:"unpublished",stale:true,checkedAt:null};
      }
      if(!match) throw Error("Georgia session unavailable");
      const batch=await officialMaster(session,match,official,commons);
      return reconcileGeorgia(session,batch,stored,"georgia");
    } catch {
      try {
        const alt=await secondary(session,commons);
        if(match && Number(alt.gaSessionId)!==match.id) throw Error("Session mismatch");
        return reconcileGeorgia(session,alt,stored,"commons");
      } catch {
        if (!stored.length) throw Error("No verifiable Georgia records");
        return {session,records:stored,source:"archive",stale:true,reason:"unavailable",
          checkedAt:previous?.checkedAt || session.last_synced_at || null};
      }
    }
  }
  async function get(input,client,{force=false}={}) {
    const session=archiveSession(input);
    const key=[session.session_id,session.year_start,session.year_end,session.is_special].join("-");
    const prior=cache.get(key);
    const usable=prior && prior.result.records.length>=session.bill_count;
    if(usable && !force && prior.until>now()) return prior.result;
    if(pending.has(key)) return pending.get(key);
    // Bound work across authenticated callers. Concurrent requests for the
    // same session share a single complete snapshot, including a cold start.
    if(pending.size>=3) throw Object.assign(Error("Refresh busy"),{status:429});
    const work=collect(session,client,usable ? prior.result : null).then(result=>{
      const ttl=result.stale ? minute : result.source==="commons" ? 2*minute :
        isClosed(session) ? 6*60*minute : 2*minute;
      cache.delete(key);
      cache.set(key,{result,until:now()+ttl});
      if(cache.size>4) cache.delete(cache.keys().next().value);
      return result;
    }).finally(()=>pending.delete(key));
    pending.set(key,work);
    return work;
  }
  // Opening a mapped bill does not have to wait for a whole-session scan.
  // The detail adapter independently matches session, number and official ID.
  async function find(input,client,id,number) {
    const session=archiveSession(input);
    const key=[session.session_id,session.year_start,session.year_end,session.is_special].join("-");
    const matches=r=>(!id || String(r.legiscan_id)===String(id)) && (!number || r.bill_number===number);
    const known=cache.get(key);
    if(known?.until>now()){
      const row=known.result.records.find(matches);
      if(row?.ga_legislation_id) return row;
    }
    if (client) {
      let query=client.from("legislative_bill_cache").select("bill_number,legiscan_id,payload")
        .eq("state","GA").eq("session_id",session.session_id);
      if(id) query=query.eq("legiscan_id",String(id));
      if(number) query=query.eq("bill_number",number);
      const {data,error}=await query.maybeSingle();
      if(!error && data && matches(data) && positive(data.payload?.ga_legislation_id) &&
         data.payload.bill_number===data.bill_number && Number(data.payload.session_id)===session.session_id &&
         data.payload.state==="GA") {
        return {...data.payload,...session,legiscan_id:data.legiscan_id,bill_number:data.bill_number};
      }
    }
    return (await get(session,client)).records.find(matches);
  }
  async function search(input,phrase,page) {
    return searchGeorgiaText(archiveSession(input),await getDirectory(),official,phrase,page);
  }
  return {get,find,getDirectory,search};
}

export const commons = createCommons();
export const georgiaArchive = createGeorgiaArchive({commons});

function writer(env) {
  const url=env.SUPABASE_URL || env.VITE_SUPABASE_URL;
  if (!url || !env.SUPABASE_SERVICE_ROLE_KEY || (env.VITE_SUPABASE_URL && url!==env.VITE_SUPABASE_URL))
    throw Error("Shared archive writer unavailable");
  return createClient(url,env.SUPABASE_SERVICE_ROLE_KEY,{auth:{autoRefreshToken:false,persistSession:false}});
}

async function sessions(client) {
  const {data,error}=await client.from("bill_session_sync_state").select("*").eq("state","GA")
    .order("year_start",{ascending:false});
  if(error || !data?.length) throw Error("Missing registered Georgia sessions");
  return data.map(archiveSession);
}

export async function loadGeorgiaArchive({env=process.env,sessionId,client,archive=georgiaArchive}={}) {
  if(env.PULSE_OFFLINE==="true" || !positive(sessionId)) throw Error("Archive unavailable");
  client ||= writer(env);
  const session=(await sessions(client)).find(s=>s.session_id===Number(sessionId));
  if(!session) throw Error("Unregistered Georgia session");
  return archive.get(session,client);
}

// A browser can never publish or provide the bill payload for this job.
export async function refreshArchive({
  env=process.env, sessionId=env.PULSE_SESSION_ID ?? env.LEGISCAN_SESSION_ID,
  client, archive=georgiaArchive, session, force=true
}={}) {
  if(env.PULSE_OFFLINE==="true" || env.PULSE_ARCHIVE_ENABLED!=="true") throw Error("Archive disabled");
  client ||= writer(env);
  if (!session) session=(await sessions(client)).find(s=>s.session_id===Number(sessionId));
  if (!session) throw Error("Unregistered Georgia session");
  const result=await archive.get(session,client,{force});
  if(result.stale || result.source!=="georgia" || result.archiveOnly || !result.records.length)
    throw Error("No complete official publication");
  if(result.session.dataset_hash===session.dataset_hash) return 0;
  // Workspace directory responses omit some control flags. Publish the
  // scheduler's trusted session metadata even when reusing a foreground read.
  const publication={...session,dataset_hash:result.session.dataset_hash,bill_count:result.records.length};
  const {data,error}=await client.rpc("publish_ga_archive",{p_session:publication,p_records:result.records});
  if(error || data!==result.records.length) throw Error("Archive write refused");
  return data;
}

// Foreground reads also refresh on demand after a sleeping host wakes up.
// Only an explicitly enabled server writer can update the durable shared copy.
export function startGeorgiaScheduler(env=process.env) {
  if (env.PULSE_OFFLINE==="true" || env.PULSE_ARCHIVE_ENABLED!=="true" || !env.SUPABASE_SERVICE_ROLE_KEY) return;
  let active=false;
  async function check() {
    if(active) return;
    active=true;
    try {
      const client=writer(env);
      const registered=await sessions(client);
      const next=await georgiaArchive.getDirectory().then(d=>newGeorgiaSessions(registered,d)).catch(()=>[]);
      for(const session of [...next,...registered]) {
        if(isClosed(session) && (session.year_end<new Date().getUTCFullYear()-1 ||
          session.last_synced_at && Date.now()-Date.parse(session.last_synced_at)<6*60*minute)) continue;
        try {
          const count=await refreshArchive({env,session,client,force:false});
          if(count) console.info("[Georgia] Official records published",session.session_id,count);
        } catch { console.warn("[Georgia] Kept existing archive for session",session.session_id); }
      }
    } catch { console.warn("[Georgia] Archive check unavailable"); }
    finally {active=false}
  }
  setTimeout(check,8000).unref();
  return setInterval(check,5*minute).unref();
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  refreshArchive().then(n=>console.log("Published rows",n)).catch(()=>{
    console.error("Archive disabled, unavailable or incomplete.");
    process.exitCode=1;
  });
}
