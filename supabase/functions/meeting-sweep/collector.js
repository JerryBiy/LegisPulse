import {buildNotes} from "./notes.js";
import {localDate,isDate,meetingDate,rooms,roomId,sessionFor,videoId} from "./sources.js";

export function rotate(items,step,count){
  if(!items.length)return [];
  return items.concat(items).slice(step*count%items.length,step*count%items.length+Math.min(items.length,count));
}
export function digest(row){
  const notes=buildNotes(row.turns);
  if(!notes.entries.length)throw Error("no usable speech");
  return {...row,notes};
}
export function mayReplace(old,row){
  if(!old)return true;
  if(old.origin==="commons")return false;
  if(row.origin==="commons")return true;
  if(old.status==="ready"&&row.status!=="ready")return false;
  if(old.origin==="vimeo"&&row.origin!=="vimeo")return false;
  return old.status!=="ready"||row.origin!==old.origin;
}
const plus=(date,days)=>new Date(date.getTime()+days*86400000).toISOString().slice(0,10);
export const fromDB=async promise=>{
  const {data,error}=await promise;
  if(error)throw Error("database request failed");
  return data;
};
const table="ga_meeting_briefs";
const compact="video_id,session_id,meeting_date,title,chamber,status,origin,commons_id,updated_at,checked_at";
const store=db=>db.from(table);
export async function persist(db,row,prior){
  if(!mayReplace(prior,row))return false;
  const stamp=new Date().toISOString();
  const patch={...row,updated_at:stamp,checked_at:stamp};
  // A late partial update must not overwrite a completed recording.
  const q=prior?store(db).update(patch).eq("video_id",row.video_id).eq("updated_at",prior.updated_at):
    store(db).upsert(patch,{onConflict:"video_id",ignoreDuplicates:true});
  const written=await fromDB(q.select("video_id"));
  return written.length===1;
}
export async function collect(db,sources,control,date=new Date()){
  const today=localDate(date),cutoff=plus(date,-21),now=date.toISOString();
  const until=Date.now()+69000;
  const cycle=Number(control.cycle)-1;
  const report={rooms:0,discovered:0,checked:0,live:0,captions:0,commons:0,waiting:0,failures:{}};
  const failures=report.failures;
  const limited=new Set();
  async function attempt(tag,work){
    if(Date.now()>=until||limited.has(tag))return;
    try{await work()}catch(e){
      failures[tag]=(failures[tag]||0)+1;
      if(e?.message==="limited")limited.add(tag);
    }
  }
  async function pool(rows,tag,fn,parallel=3){
    const queue=[...rows];
    await Promise.all(Array.from({length:parallel},async()=>{
      while(queue.length&&Date.now()<until){
        const row=queue.shift();
        await attempt(tag,()=>fn(row));
      }
    }));
  }
  const sessions=await fromDB(db.from("bill_session_sync_state").select("session_id,year_start,year_end,is_special,state")
    .eq("state","GA").gte("year_end",Number(cutoff.slice(0,4))));
  const rows=await fromDB(store(db).select(compact).gte("meeting_date",cutoff).order("checked_at",{ascending:true}).limit(1000));
  const seen=new Map(rows.map(row=>[row.video_id,row]));
  const candidate=new Map();
  const roomSet=new Set([...rooms,...control.rooms]);
  for(const row of rows){
    if(row.status==="live"||(["partial","pending"].includes(row.status)&&
      date.getTime()-Date.parse(row.checked_at)>30*60000))candidate.set(row.video_id,row);
  }
  if(cycle%12===0){
    await attempt("calendar",async()=>{
      const latest=await fromDB(db.from("ga_meetings_cache").select("video_url").eq("state","GA")
        .gte("start_time",cutoff).order("start_time",{ascending:false}).limit(600));
      for(const r of latest){
        const id=roomId(r.video_url);
        if(id&&roomSet.size<60)roomSet.add(id);
      }
    });
  }
  const allRooms=[...roomSet];
  // A room may list a pending live event for weeks before it starts. Retain
  // the current head so its transition to live is checked on each sweep.
  const heads={...control.report?.heads};
  await pool(rotate(allRooms,cycle,8),"room",async r=>{
    const shows=await sources.room(r);
    report.rooms++;
    if(shows[0])heads[r]=shows[0].id;
    for(const [i,v] of shows.entries()){
      const day=meetingDate(v.title);
      if(seen.has(v.id)||candidate.has(v.id))continue;
      // The first clip can be an upcoming event created several months ago.
      if(i===0||day&&day>=cutoff||!day&&isDate(v.uploaded)&&v.uploaded>=cutoff)
        candidate.set(v.id,{video_id:v.id,day,uploaded:v.uploaded});
    }
  },4);
  report.heads=heads;
  for(const id of Object.values(heads)){
    if(videoId(id)&&!seen.has(id)&&!candidate.has(id))candidate.set(id,{video_id:id});
  }
  report.discovered=candidate.size;
  const updated=new Set();
  const save=async(row,prior)=>{
    if(await persist(db,row,prior)){
      updated.add(row.video_id);
      if(row.origin==="vimeo")report.captions++;
      if(row.origin==="commons")report.commons++;
    }
  };
  // Prefer Georgia Commons when it publishes a completed transcript.
  if(cycle%3===0)await attempt("directory",async()=>{
    const copied=new Set(rows.map(r=>r.commons_id).filter(Boolean));
    const cards=(await sources.recent()).filter(m=>m.date>=cutoff&&!copied.has(m.id));
    await pool(rotate(cards,Math.floor(cycle/3),4),"commons",async card=>{
      const row=digest(await sources.commons(card,sessions));
      await save(row,seen.get(row.video_id));
    },2);
  });
  const rank=row=>row.status==="live"?0:row.status?2:1;
  const sorted=[...candidate.values()].sort((a,b)=>rank(a)-rank(b));
  await pool(sorted.slice(0,32),"video",async item=>{
    const id=item.video_id;
    if(updated.has(id))return;
    const prior=seen.get(id);
    const v=await sources.video(id);
    report.checked++;
    if(v.pending){
      if(prior?.status==="live"&&date.getTime()-Date.parse(prior.checked_at)>30*60000)
        await save({video_id:id,origin:prior.origin,status:prior.origin?"partial":"pending"},prior);
      return;
    }
    const day=v.live?prior?.meeting_date||today:v.day||prior?.meeting_date||item.day||item.uploaded;
    if(!isDate(day)||day<cutoff||day>today)return;
    const session=sessionFor(sessions,day,v.title);
    if(!session)return;
    const base={video_id:id,meeting_date:day,session_id:session.session_id,chamber:v.chamber,title:v.title};
    if(v.live)report.live++;
    if(v.caption)await attempt("captions",async()=>{
      const turns=await sources.captions(v.caption);
      const row=digest({...base,turns,origin:"vimeo",status:v.live?"live":"ready"});
      await save(row,prior);
    });
    if(updated.has(id))return;
    report.waiting++;
    const status=v.live?"live":prior?.origin?"partial":"pending";
    if(!prior||prior.status!==status||prior.title!==v.title)await save({...base,status,origin:prior?.origin||null},prior);
    else await fromDB(store(db).update({checked_at:now}).eq("video_id",id).eq("updated_at",prior.updated_at));
  },4);
  if(Date.now()>=until)failures.time=1;
  return {report,rooms:allRooms};
}

export async function device(db,command,date=new Date(),origin="whisper"){
  if(!["zipformer","whisper"].includes(origin))throw Error("invalid transcriber");
  const recent=plus(date,-14);
  if(command.action==="poll"){
    // Only public videos already authenticated by the collector. No URL,
    // private recording, message or prompt ever goes to a speech worker.
    const jobs=await fromDB(store(db).select("video_id,status,updated_at,origin").gte("meeting_date",recent)
      .in("status",["live","pending","partial"]).order("updated_at",{ascending:true}).limit(100));
    const actionable=jobs.filter(j=>j.origin!=="vimeo"&&j.origin!=="commons"&&
      (j.status==="live"||j.origin===origin||date.getTime()-Date.parse(j.updated_at)>=30*60000));
    return {jobs:actionable.sort((a,b)=>Number(b.status==="live")-Number(a.status==="live")).slice(0,12)};
  }
  if(command.action!=="submit"||!videoId(command.id)||typeof command.complete!=="boolean"||
    !Array.isArray(command.turns)||command.turns.length>1500)throw Error("invalid submission");
  const prior=await fromDB(store(db).select(compact+",turns").eq("video_id",command.id).gte("meeting_date",recent).maybeSingle());
  if(!prior||prior.status==="ready"||prior.origin&&prior.origin!==origin&&
    !(origin==="zipformer"&&prior.origin==="whisper"))return {stop:true};
  if(origin==="zipformer"&&command.expectedLive!==(prior.status==="live"))return {stop:true};
  if(command.complete&&prior.status==="live")return {stop:false};
  // A live playlist may begin after the hearing has started. Once a replay
  // exists, rebuild from its time zero instead of mixing two clocks.
  const restart=prior.status!=="live"&&command.restart===true&&command.turns.length;
  const byTime=new Map((restart?[]:prior.turns).map(t=>[t.seconds,t]));
  for(const t of command.turns){
    if(typeof t?.text!=="string"||!t.text.trim()||t.text.length>1500||!Number.isFinite(t.seconds)||t.seconds<0||t.seconds>=86400)
      throw Error("invalid passage");
    byTime.set(t.seconds,{seconds:t.seconds,text:t.text.trim()});
  }
  const turns=[...byTime.values()].sort((a,b)=>a.seconds-b.seconds);
  if(!turns.length||turns.length>15000||JSON.stringify(turns).length>1500000)throw Error("invalid transcript");
  const notes=buildNotes(turns);
  const status=prior.status==="live"?"live":!notes.entries.length?"pending":command.complete?"ready":"partial";
  const row={video_id:command.id,origin,turns,status,notes};
  return {saved:await persist(db,row,prior)};
}
