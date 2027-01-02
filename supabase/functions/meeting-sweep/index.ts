import {createClient} from "npm:@supabase/supabase-js@2.98.0";
import webvtt from "npm:node-webvtt@2.0.0";
import {collect,device,fromDB} from "./collector.js";
import {publicSources} from "./sources.js";

const respond=(body:unknown,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"no-store"}});
const deny=()=>respond({error:"Unauthorized"},401);
const table="legivo_sweep_control";
const tick=()=>new Date().toISOString();
const max=500000;
async function payload(req:Request){
  if(!req.body||Number(req.headers.get("content-length"))>max)throw Error();
  const reader=req.body.getReader(),decoder=new TextDecoder();
  let bytes=0,str="";
  for(;;){
    const {value,done}=await reader.read();
    if(done)break;
    bytes+=value.byteLength;
    if(bytes>max){await reader.cancel();throw Error()}
    str+=decoder.decode(value,{stream:true});
  }
  return JSON.parse(str+decoder.decode());
}
Deno.serve(async req=>{
  if(req.method!=="POST")return deny();
  let input;
  try{input=await payload(req)}catch{return respond({error:"Invalid request"},400)}
  const key=req.headers.get("x-legivo-device")||"";
  const worker=/^[0-9a-f]{64}$/.test(key);
  if(!worker&&!/^[a-f0-9-]{36}$/.test(input?.ticket))return deny();
  const db=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    {auth:{autoRefreshToken:false,persistSession:false,detectSessionInUrl:false}});
  try{
    if(worker){
      // Each device receives one revocable capability, never a database key.
      const hash=new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(key)));
      const digest=Array.from(hash,n=>n.toString(16).padStart(2,"0")).join("");
      const allowed=await fromDB(db.from(table).update({device_seen:tick()}).eq("id",1)
        .eq("enabled",true).eq("device_hash",digest).select("id").maybeSingle());
      if(!allowed)return deny();
      return respond(await device(db,input));
    }
    // Verify and consume the cron ticket atomically. No state or URLs from the caller.
    const job=await fromDB(db.from(table).update({nonce:null,started_at:tick()})
      .eq("id",1).eq("enabled",true).eq("nonce",input.ticket)
      .gt("requested_at",new Date(Date.now()-120000).toISOString()).select("cycle,rooms,report").maybeSingle());
    if(!job)return deny();
    let result;
    try{
      result=await collect(db,publicSources(webvtt.parse),job);
    }catch{
      result={report:{failures:{sweep:1}}};
    }
    await fromDB(db.from(table).update({...result,finished_at:tick()}).eq("id",1).eq("cycle",job.cycle));
    return respond(result.report);
  }catch{return respond({error:"Meeting service unavailable"},503)}
});
