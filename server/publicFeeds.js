// Only fixed public sources. No user inputs, account data, cookies or API keys.
import {readFile,writeFile} from 'node:fs/promises'
import {pathToFileURL} from 'node:url'
import {parseFragment} from 'parse5'
import {commons} from './archive.js'
import {atlantaMeetingsPath,atlantaUpcomingPath} from './georgiaCommons.js'
import {plain} from './atlanta.js'
import {transcriptBills} from '../supabase/functions/meeting-sweep/notes.js'
import {xReadsEnabled} from './xFeedSync.js'

const offices={house:'https://house-press.com',senate:'https://senatepress.net'}
const postsPath='/wp-json/wp/v2/posts?per_page=50&_fields=id,date_gmt,link,title,content'
const artifacts={
  georgia:new URL('../src/data/georgiaPress.json',import.meta.url),
  atlanta:new URL('../src/data/atlantaMeetings.json',import.meta.url)
}
const interval=15*60*1000
const maxBytes=1024*1024

async function readPress(office){
  const res=await fetch(offices[office]+postsPath,{
    headers:{Accept:'application/json'},redirect:'error',credentials:'omit',signal:AbortSignal.timeout(10000)
  })
  if(!res.ok||!res.headers.get('content-type')?.includes('application/json')||
    Number(res.headers.get('content-length'))>maxBytes){
    await res.body?.cancel()
    throw Error('Press office unavailable')
  }
  const chunks=[]
  let size=0
  for await(const chunk of res.body){
    size+=chunk.length
    if(size>maxBytes)throw Error('Response too large')
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

// Return only metadata and bill numbers. The article stays at the press office.
export function pressRecords(office,items){
  if(!Object.hasOwn(offices,office)||!Array.isArray(items))throw Error('Invalid press response')
  const records=new Map()
  for(const post of items.slice(0,50)){
    if(!Number.isSafeInteger(post?.id)||post.id<=0||typeof post.title?.rendered!=='string'||
      typeof post.link!=='string'||!/^20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d$/.test(post.date_gmt))continue
    const date=post.date_gmt+'Z'
    if(!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,19)!==post.date_gmt)continue
    let url
    try{url=new URL(post.link)}catch{continue}
    if(url.origin!==offices[office]||url.username||url.password||url.search||url.hash||url.pathname==='/'||url.href.length>650)continue
    const title=plain(parseFragment(post.title.rendered))
    if(!title||title.length>500)continue
    const body=typeof post.content?.rendered==='string'?plain(parseFragment(post.content.rendered)):''
    const bills=transcriptBills([{text:title+'\n'+body,seconds:0}]).map(b=>b.bill)
    records.set(post.id,{id:post.id,title,date,url:url.href,bills})
  }
  if(!records.size)throw Error('No verified press releases')
  return [...records.values()]
}

const cityPortal='https://atlantacityga.iqm2.com/Citizens/'
const docTypes={agenda:'14',minutes:'15',packet:'12'}
function cityDocument({kind,url,status}){
  if(typeof url!=='string'||!url.startsWith(cityPortal))return false
  const path=url.slice(cityPortal.length)
  if(kind==='video')return status==='linked'&&/^SplitView\.aspx\?Mode=Video&MeetingID=\d+$/.test(path)
  const doc=path.match(/^FileOpen\.aspx\?Type=(\d+)&ID=\d+&Inline=True$/)
  return doc && docTypes[kind]===doc[1] && status===(kind==='packet'?'linked':'published')
}

export function meetingRecords(data,upcoming){
  if(!Array.isArray(data?.meetings))throw Error('Invalid Atlanta response')
  // An explicitly empty calendar clears previously scheduled meetings.
  if(upcoming && data.total===0 && !data.meetings.length)return []
  const records=new Map()
  for(const m of data.meetings.slice(0,40)){
    if(m?.place?.id!=='city:atlanta'||m.jurisdiction?.id!=='city:atlanta'||m.jurisdiction.place_fips!=='1304000'||
      m.body?.level!=='municipal'||!/^atlanta-[a-z0-9-]{1,120}$/.test(m.body.id)||
      typeof m.body.name!=='string'||!m.body.name.trim()||m.body.name.length>200||
      m.upcoming!==upcoming||!/^20\d\d-\d\d-\d\d$/.test(m.date)||!Number.isFinite(Date.parse(m.date))||
      new Date(m.date).toISOString().slice(0,10)!==m.date||m.id!==m.date+'/'+m.body.id||!Array.isArray(m.sources))continue
    const links={}
    for(const source of m.sources){
      if(!source||!cityDocument(source))continue
      if(['agenda','minutes'].includes(source.kind)&&source.document!==source.kind+':'+m.id)continue
      links[source.kind]=source.url
    }
    if(!Object.keys(links).length)continue
    const time=/^(?:[1-9]|1[0-2]):[0-5]\d [AP]M$/.test(m.start_time)?m.start_time:null
    records.set(m.id,{id:m.id,title:m.body.name,date:m.date,time,links})
  }
  if(!records.size)throw Error('No verified Atlanta meetings')
  return [...records.values()].sort((a,b)=>upcoming?a.date.localeCompare(b.date):b.date.localeCompare(a.date))
}

const loaders={
  georgia:{
    house:async()=>pressRecords('house',await readPress('house')),
    senate:async()=>pressRecords('senate',await readPress('senate'))
  },
  atlanta:{
    upcoming:async()=>meetingRecords(await commons(atlantaUpcomingPath),true),
    recent:async()=>meetingRecords(await commons(atlantaMeetingsPath),false)
  }
}
const readSaved=async feed=>JSON.parse(await readFile(artifacts[feed],'utf8'))

// Cache and coalesce per feed, preserving the last successful check per source.
export function createFeed(sources,readSnapshot,now=Date.now){
  let previous,next=0,pending
  return async function get(offline=false){
    if(offline)return Object.fromEntries(Object.entries(await readSnapshot()).map(([k,s])=>[k,{...s,available:false}]))
    if(previous&&now()<next)return previous
    if(!pending){
      pending=(async()=>{
        const saved=previous||await readSnapshot()
        const entries=await Promise.all(Object.entries(sources).map(async([key,load])=>{
          try{
            const records=await load()
            return [key,{checked:new Date(now()).toISOString(),available:true,records}]
          }catch{
            return [key,{records:[],...saved[key],available:false}]
          }
        }))
        previous=Object.fromEntries(entries)
        next=now()+interval
        return previous
      })().finally(()=>{pending=null})
    }
    return pending
  }
}
const feeds=Object.fromEntries(Object.entries(loaders).map(([key,sources])=>[key,createFeed(sources,()=>readSaved(key))]))
export async function serveFeed(req,res,feed,env=process.env){
  if(req.method!=='GET'||(feed==='atlanta'&&(env.VITE_MUNICIPAL_ENABLED==='false'||env.VITE_PULSE_2==='false'))){
    res.writeHead(404).end()
    return
  }
  try{
    const sources=await feeds[feed](env.PULSE_OFFLINE==='true')
    const payload=feed==='georgia'?{...sources,xEnabled:xReadsEnabled(env)}:sources
    res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'public, max-age=60','X-Content-Type-Options':'nosniff'})
    res.end(JSON.stringify(payload))
  }catch{res.writeHead(503).end()}
}

export async function readCityDocument(meetings,kind,id,load=commons){
  if(!['agenda','minutes'].includes(kind))return null
  const row=[...meetings.upcoming.records,...meetings.recent.records].find(m=>m.id===id)
  // Only an entry already validated in the fixed city feed may cause a lookup.
  if(!row?.links[kind])return null
  const key=kind+':'+id
  const doc=await load('documents/'+key)
  if(doc?.id!==key||doc.doc_type!==(kind==='agenda'?'agenda':'meeting_minutes')||
    doc.jurisdiction_id!=='city:atlanta'||doc.level!=='municipal'||doc.body_id!==id.split('/')[1]||
    doc.meeting?.id!==id||doc.source_url!==row.links[kind]||doc.has_text!==true||
    typeof doc.text!=='string'||!doc.text.trim()||doc.text.length>1200000)throw Error('Document not verified')
  return {id:key,source:doc.source_url,text:doc.text}
}

export async function serveCityDocument(req,res,path,env=process.env){
  const match=path.match(/^\/api\/civic\/atlanta\/documents\/(agenda|minutes)\/(20\d\d-\d\d-\d\d\/atlanta-[a-z0-9-]{1,120})$/)
  if(!match||req.method!=='GET'||env.VITE_MUNICIPAL_ENABLED==='false'||env.VITE_PULSE_2==='false'||env.PULSE_OFFLINE==='true'){
    res.writeHead(404).end()
    return
  }
  try{
    const data=await readCityDocument(await feeds.atlanta(),match[1],match[2])
    if(!data){res.writeHead(404).end();return}
    res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'public, max-age=900','X-Content-Type-Options':'nosniff'})
    res.end(JSON.stringify(data))
  }catch{res.writeHead(503).end()}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  for(const [name,sources] of Object.entries(loaders)){
    const data=await createFeed(sources,async()=>({}))()
    for(const [key,s] of Object.entries(data))console.log(name,key,s.available,s.records.length)
    if(Object.values(data).some(s=>!s.available))process.exitCode=1
    else if(process.argv.includes('--write')){
      for(const s of Object.values(data))s.available=false
      await writeFile(artifacts[name],JSON.stringify(data,null,2)+'\n')
    }
  }
}
