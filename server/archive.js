// Explicit server job only. Input comes directly from LegiScan, never from the browser.
import { createClient } from "@supabase/supabase-js";
import { pathToFileURL } from "node:url";
import { normalizeMasterList } from "../src/services/legiscanMapping.js";

export async function refreshArchive({ env=process.env, send=fetch, publish }={}) {
  if (env.PULSE_OFFLINE === "true" || env.PULSE_ARCHIVE_ENABLED !== "true" || !env.LEGISCAN_API_KEY)
    throw Error("Archive disabled");
  const id=Number(env.LEGISCAN_SESSION_ID);
  if (!Number.isSafeInteger(id) || id<=0) throw Error("Session required");
  const source=async operation=>{
    const url=new URL("https://api.legiscan.com/");
    url.searchParams.set("op",operation);
    url.searchParams.set("key",env.LEGISCAN_API_KEY);
    if (operation==="getSessionList") url.searchParams.set("state","GA");
    else url.searchParams.set("id",String(id));
    const response=await send(url,{redirect:"error",signal:AbortSignal.timeout(60000)});
    if(!response.ok)throw Error("Source unavailable");
    const value=await response.json();
    if(value.status!=="OK")throw Error("Source unavailable");
    return value;
  };
  const directory=await source("getSessionList");
  const entry=directory.sessions?.find(s=>Number(s.session_id)===id);
  if(!entry || (entry.state && entry.state!=="GA"))throw Error("Session unavailable");
  const result=await source("getMasterList");
  const declared=result.masterlist?.session?.session || result.masterlist?.session;
  if(Number(declared?.session_id)!==id || (declared.state && declared.state!=="GA"))
    throw Error("Inconsistent provider session");
  const records=normalizeMasterList(result,id).map(bill=>{
    delete bill._pendingCommitteeId;
    delete bill._primarySponsorPeopleId;
    if(!/^(HB|SB|HR|SR)\d+[A-Z]*$/.test(bill.bill_number)||!/^\d+$/.test(String(bill.legiscan_id)))
      throw Error("Unrecognized bill identity");
    return {...bill,legiscan_id:String(bill.legiscan_id)};
  });
  if(!records.length||records.length!==Object.keys(result.masterlist).length-1)
    throw Error("Partial archive");
  const session={
    session_id:id, state:"GA", session_name:entry.session_name||entry.session_title||entry.name||String(id),
    year_start:entry.year_start,year_end:entry.year_end, is_prior:Number(entry.prior)===1,
    is_special:Number(entry.special)===1,is_sine_die:Number(entry.sine_die)===1,dataset_hash:entry.dataset_hash||null
  };
  if(publish) return publish(session,records);
  const client=createClient(env.SUPABASE_URL,env.SUPABASE_SERVICE_ROLE_KEY,{
    auth:{autoRefreshToken:false,persistSession:false}
  });
  const {data,error}=await client.rpc("publish_ga_archive",{p_session:session,p_records:records});
  if(error)throw Error("Archive write refused");
  return data;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  refreshArchive().then(n=>console.log("Published rows",n)).catch(()=>{
    console.error("Archive inactive or validation failed. No automatic retry.");
    process.exitCode=1;
  });
}
