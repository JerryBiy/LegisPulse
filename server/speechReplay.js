// Operator-only real-media integration test. Never use user-supplied data here.
// Both the original broadcast and the replay are confined to a separate store.
import {collect,device,fromDB} from '../supabase/functions/meeting-sweep/collector.js'
import {publicSources} from '../supabase/functions/meeting-sweep/sources.js'

const recording='1170095830'
const day='2026-03-03'
const asOf=new Date(day+'T18:00:00Z')
const runs='legivo_replay_runs', meetings='legivo_replay_meetings'

export function sandbox(db){
  return {from(name){
    if(name==='bill_session_sync_state')return db.from(name)
    if(name==='ga_meeting_briefs')return db.from(meetings)
    throw Error('Unexpected replay relation')
  }}
}

async function discover(store,live,lookup){
  const video=await lookup(recording)
  if(video.id!==recording||video.day!==day||video.chamber!=='House'||video.pending||video.live)
    throw Error('Unexpected source')
  // Simulate only the room signal and broadcast clock. Suppress captions
  // and indexed text deliberately, so only freshly decoded audio can win.
  const signals={
    room:async()=>[{id:recording,title:video.title,uploaded:day}],
    video:async id=>{
      if(id!==recording)throw Error('Unexpected video')
      return {...video,live,caption:undefined}
    }
  }
  const result=await collect(store,signals,{cycle:2,rooms:[]},asOf)
  if(!result)throw Error('Discovery failed')
}

export async function processReplay(db,claim,ticket,{processJob,run,lookup=publicSources().video}){
  const store=sandbox(db)
  const entry=async()=>fromDB(db.from(meetings).select('status,origin,turns,notes').eq('video_id',recording).maybeSingle())
  let setup,phase,code='lookup',window,report,verified=false
  const started=Date.now()
  try{
    // A production lease, even a health probe, cannot launch this test by itself.
    setup=await fromDB(db.from(runs).select('phase,events,position').eq('id',1).eq('ticket',ticket).maybeSingle())
    phase=setup?.phase
    if(!['live','recording'].includes(phase))return
    const live=phase==='live'
    const last=setup.events.at(-1)
    if(!last||last.phase!==phase){
      code='discovery'
      await discover(store,live,lookup)
    }
    code='state'
    const prior=await entry()
    if(!prior||(prior.status==='live')!==live||prior.status==='ready')throw Error()
    const job={video_id:recording,status:prior.status,position:setup.position,replay:true,lease:claim.lease}
    const adapter={...store,rpc:async(name,args)=>{
      if(name!=='finish_cloud_speech')throw Error('Unexpected replay operation')
      report=args
      return {data:true}
    }}
    code='window'
    await processJob(adapter,job,{
      run:async input=>{
        try{window=await run(input);return window}
        catch(error){code=error.failure||'media';throw error}
      },
      publish:(connection,command,_date,origin)=>device(connection,command,asOf,origin)
    })
    if(!report||!['advanced','complete'].includes(report.p_result)){
      if(report&&report.p_result!=='failed')code=report.p_result
      throw Error()
    }
    code='validation'
    const saved=await entry()
    const turns=saved.turns
    const entries=saved.notes.entries
    if(!Array.isArray(turns)||!Array.isArray(entries)||
      (turns.length&&saved.origin!=='zipformer')||
      turns.some((t,i)=>i&&t.seconds<=turns[i-1].seconds)||
      entries.some(e=>turns[e.turn]?.seconds!==e.seconds||!turns[e.turn].text.includes(e.quote)))throw Error()
    const endLive=live&&window.end_of_broadcast===true
    const done=!live&&report.p_result==='complete'
    if((done||endLive)&&(!turns.length||!entries.length||saved.status!==(done?'ready':'live')))throw Error()
    const event={phase,at:new Date().toISOString(),status:saved.status,ms:Date.now()-started,
      offset:report.p_position.offset,seq:report.p_position.next,bytes:report.p_bytes,
      heard:window.turns.length,turns:turns.length,notes:entries.length,restart:window.restart}
    code='save'
    const update={events:[...setup.events,event],position:report.p_position,phase:endLive?'recording':done?'done':phase,
      error_code:null,ticket:null,...(endLive?{live_copy:saved}:{}),...(done?{finished_at:event.at}:{})}
    const row=await fromDB(db.from(runs).update(update).eq('id',1).eq('ticket',ticket).select('id').maybeSingle())
    verified=!!row
  }catch{
    if(setup){
      await db.from(runs).update({ticket:null,error_code:code,phase:'failed',finished_at:new Date().toISOString()})
        .eq('id',1).eq('ticket',ticket)
    }
  }finally{
    await db.rpc('finish_cloud_speech',{p_lease:claim.lease,p_result:verified?'verified':'failed',
      p_position:null,p_bytes:report?.p_bytes||0})
  }
}
