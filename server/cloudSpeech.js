// The job comes only from the one-time database claim. Never accept media,
// credentials, or a video selection from the incoming HTTP request.
import {spawn} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {budgetClient} from './aiBudget.js'
import {device} from '../supabase/functions/meeting-sweep/collector.js'

const worker=fileURLToPath(new URL('../worker/local-speech/cloud.py',import.meta.url))
const nonce=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
const megabyte=1024*1024
export function roomForSpeech(){
  const constrained=process.constrainedMemory?.()||512*megabyte
  // Leave headroom for decoding and the longer, sentence-sized audio slices.
  return constrained-process.memoryUsage().rss>256*megabyte
}

export function runWindow(job,python='python3'){
  return new Promise((resolve,reject)=>{
    const args=['-B','-S',worker]
    if(job.check_only)args.push('--check')
    const child=spawn(python,args,{
      timeout:150000,killSignal:'SIGKILL',windowsHide:true,
      env:{PATH:process.env.PATH,SystemRoot:process.env.SystemRoot,LANG:'C.UTF-8',PYTHONUTF8:'1'},
      stdio:['pipe','pipe','pipe']
    })
    let raw='',failure='worker'
    child.stderr.on('data',data=>{
      // Never include signed media URLs, stderr or speech content in diagnostics.
      const code=String(data).match(/^Public speech unavailable: ([a-zA-Z]{1,40}) (\d{1,3})\s*$/)
      if(code)failure=code[1]+'-'+code[2]
    })
    child.on('error',reject)
    child.stdin.on('error',()=>{})
    child.stdout.setEncoding('utf8')
    child.stdout.on('data',chunk=>{
      raw+=chunk
      if(raw.length>480000)child.kill('SIGKILL')
    })
    child.on('close',code=>{
      if(code||code===null||raw.length>480000)return reject(Object.assign(Error('Speech process failed'),{failure}))
      try{resolve(JSON.parse(raw))}catch{reject(Error('Invalid worker result'))}
    })
    const {video_id,status,position}=job
    child.stdin.end(job.check_only?'':JSON.stringify({video_id,status,position,replay:job.replay===true}))
  })
}

export async function processSpeech(db,job,{run=runWindow,room=roomForSpeech,publish=device}={}){
  let result='failed',position=null,bytes=0
  try{
    if(!room()){result='busy';return}
    const output=await run(job)
    if(job.check_only){
      if(output?.ok!==true)throw Error()
      console.log('[public-speech] verified Zipformer, peak MiB',Number(output.peak_mb),'time ms',Number(output.elapsed_ms))
      result='verified'
      return
    }
    if(output?.wait){result='waiting';return}
    const {turns,complete,restart,position:cursor}=output
    const live=job.status==='live'
    if(!cursor||cursor.live!==live||!Number.isSafeInteger(cursor.next)||cursor.next<0||
      !Number.isFinite(cursor.offset)||cursor.offset<=0||cursor.offset>=86400||
      typeof cursor.heard!=='boolean'||!Array.isArray(turns)||typeof complete!=='boolean'||
      typeof restart!=='boolean'||(live&&complete)||!Number.isSafeInteger(output.bytes)||
      output.bytes<0||output.bytes>40000000)throw Error()
    bytes=output.bytes
    if(turns.length||(complete&&cursor.heard)){
      const saved=await publish(db,{action:'submit',id:job.video_id,complete,restart,turns,
        expectedLive:live},new Date(),'zipformer')
      if(!saved.saved){result='superseded';return}
    }
    position=cursor
    result=complete?(cursor.heard?'complete':'silent'):'advanced'
  }catch{
    console.error('[public-speech] window failed; will retry')
  }finally{
    const {error}=await db.rpc('finish_cloud_speech',{p_lease:job.lease,p_result:result,p_position:position,p_bytes:bytes})
    if(error)throw Error('Cannot advance speech job')
  }
}

export function buildSpeechHandler({env=process.env,getClient=budgetClient,processJob=processSpeech}={}){
  let db,running=false
  return async (req,res)=>{
    const reply=status=>{res.writeHead(status,{'Cache-Control':'no-store'});res.end()}
    if(env.PULSE_OFFLINE==='true'||req.method!=='POST')return reply(404)
    if(running)return reply(409)
    let ticket,replay
    try{
      let body=''
      for await(const chunk of req){
        body+=chunk
        if(body.length>256)return reply(413)
      }
      const request=JSON.parse(body)
      ticket=request?.ticket
      replay=request?.replay===true
      if(typeof ticket!=='string'||!nonce.test(ticket))return reply(401)
    }catch{return reply(400)}
    if(running)return reply(409)
    try{
      running=true
      db??=getClient(env)
      const {data:job,error}=await db.rpc('claim_cloud_speech',{p_ticket:ticket})
      if(error)return reply(503)
      if(!job?.lease)return reply(401)
      reply(202)
      if(job.check_only&&replay){
        const {processReplay}=await import('./speechReplay.js')
        await processReplay(db,job,ticket,{processJob,run:runWindow})
      }else await processJob(db,job)
    }catch{
      if(!res.headersSent)reply(503)
      else console.error('[public-speech] lease will expire')
    }finally{running=false}
  }
}
