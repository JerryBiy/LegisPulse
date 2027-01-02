// Only the server assigns rates, the principal and the reservation amount.
// One USD per million tokens is one microdollar per token.
import {createClient} from '@supabase/supabase-js'
import {spawn} from 'node:child_process'
import {Buffer} from 'node:buffer'

const unavailable=(status=503)=>{throw Object.assign(Error('AI allowance unavailable'),{status})}
const published={
  'gpt-6-luna':[0.10,0.50],
  'gpt-4o-mini':[0.15,0.60],
  'gpt-4.1-mini':[0.40,1.60]
}
export function chatRates(env,model){
  const key=String(model).replace(/-\d{4}-\d\d-\d\d$/,'')
  const rates=Object.hasOwn(published,key)?published[key]:null
  const custom=[env.PULSE_AI_INPUT_USD_PER_MILLION,env.PULSE_AI_OUTPUT_USD_PER_MILLION].map(Number)
  // Higher operator rates are conservative. Missing prices never imply free AI.
  if(custom.every(n=>Number.isFinite(n)&&n>0))return custom.map((n,i)=>Math.max(n,rates?.[i]||0))
  if(!rates)unavailable()
  return rates
}
export function chatQuote(env,body){
  const {model,max_tokens,max_completion_tokens}=JSON.parse(body)
  const [input,output]=chatRates(env,model)
  const limit=max_completion_tokens??max_tokens
  if(!Number.isSafeInteger(limit)||limit<1)unavailable()
  const cost=(a,b)=>Math.ceil(input*a+output*b)
  // The app sends text and schemas only. Bound the prompt by UTF-8 bytes
  // including the JSON structure, with extra space for message framing.
  const max=cost(Buffer.byteLength(body)+1024,limit)
  return {max,final:data=>{
    const u=data?.usage
    return u&&Number.isSafeInteger(u.prompt_tokens)&&u.prompt_tokens>0&&
      Number.isSafeInteger(u.completion_tokens)&&u.completion_tokens>=0?
      cost(u.prompt_tokens,u.completion_tokens):max
  }}
}

// Decode and repackage a bounded mono window. Browser-supplied duration,
// timestamps, formats and filenames are never used to price an upload.
let decoding=0
export async function normalizeAudio(audio,executable='ffmpeg'){
  if(decoding>=2)unavailable(429)
  const input=Buffer.from(await audio.arrayBuffer())
  const format={'audio/webm':'webm','audio/ogg':'ogg','audio/wav':'wav','audio/mpeg':'mp3','audio/mp4':'mov'}[audio.type.split(';')[0]]
  if(!format||input.length<16)unavailable(400)
  const max=90*32000
  decoding++
  try{
    const pcm=await new Promise((resolve,reject)=>{
      const parts=[]
      let length=0
      const decoder=spawn(executable,['-nostdin','-v','error','-max_alloc','16777216','-protocol_whitelist','pipe',
        '-threads','1','-f',format,'-i','pipe:0','-map','0:a:0','-vn','-t','91','-ar','16000','-ac','1',
        '-f','s16le','pipe:1'],{windowsHide:true,timeout:12000,killSignal:'SIGKILL',
          env:{PATH:process.env.PATH,SystemRoot:process.env.SystemRoot},stdio:['pipe','pipe','ignore']})
      decoder.stdout.on('data',part=>{
        length+=part.length
        if(length>max)decoder.kill('SIGKILL')
        else parts.push(part)
      })
      decoder.once('error',()=>reject(Object.assign(Error('No audio decoder'),{status:503})))
      decoder.stdin.on('error',()=>{})
      decoder.stdin.end(input)
      decoder.once('close',code=>code===0&&length>=2&&length<=max?resolve(Buffer.concat(parts)):
        reject(Object.assign(Error('Invalid capture'),{status:length>max?413:400})))
    })
    const header=Buffer.from('524946460000000057415645666d74201000000001000100803e0000007d0000020010006461746100000000','hex')
    header.writeUInt32LE(pcm.length+36,4)
    header.writeUInt32LE(pcm.length,40)
    return {audio:new Blob([header,pcm],{type:'audio/wav'}),seconds:Math.ceil(pcm.length/32000)}
  }finally{decoding--}
}

export async function audioQuote(env,form,decode=normalizeAudio){
  const model=String(form.get('model'))
  const micros=model==='whisper-1'?6000:/^gpt-transcribe(?:-\d{4}-\d\d-\d\d)?$/.test(model)?4500:0
  const rate=Math.max(micros,Math.ceil(Number(env.PULSE_AUDIO_USD_PER_MINUTE||0)*1e6))
  if(!Number.isSafeInteger(rate)||rate<=0)unavailable()
  const {audio,seconds}=await decode(form.get('file'))
  form.set('file',audio,'capture.wav')
  const max=Math.ceil(rate*Math.max(1,seconds)/60)
  return {max,final:()=>max}
}

export function budgetClient(env){
  const url=env.SUPABASE_URL||env.VITE_SUPABASE_URL
  if(!url||!env.SUPABASE_SERVICE_ROLE_KEY||(env.VITE_SUPABASE_URL&&url!==env.VITE_SUPABASE_URL))unavailable()
  return createClient(url,env.SUPABASE_SERVICE_ROLE_KEY,{auth:{autoRefreshToken:false,persistSession:false}})
}

export function createMeter(env,{getClient=budgetClient,decode=normalizeAudio}={}){
  let db
  return (user,kind,send)=>async(url,options)=>{
    if(!user)unavailable()
    const quote=kind==='speech'?await audioQuote(env,options.body,decode):chatQuote(env,options.body)
    db??=getClient(env)
    const {data:ticket,error}=await db.rpc('reserve_ai_cost',{p_user_id:user,p_kind:kind,p_amount:quote.max})
    if(error)unavailable()
    if(!ticket)unavailable(402)
    // On uncertain delivery, retain the maximum. Never retry a paid request.
    let charge=quote.max
    try{
      const response=await send(url,options)
      if(response.ok)charge=quote.final(await response.clone().json())
      else if([400,401,402,403,404,413,415,422,429].includes(response.status))charge=0
      return response
    }finally{
      try{
        const settled=await db.rpc('finish_ai_cost',{p_ticket:ticket,p_amount:charge})
        if(settled.error)throw Error()
      }catch{
        // The reservation still counts. Retrying only settlement is idempotent.
        try{
          const retry=await db.rpc('finish_ai_cost',{p_ticket:ticket,p_amount:charge})
          if(retry.error)throw Error()
        }catch{console.error('[allowance] settlement pending, funds remain reserved')}
      }
    }
  }
}
