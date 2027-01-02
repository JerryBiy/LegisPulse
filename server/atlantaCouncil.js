// Derive the city feed from actual Atlanta documents. Exclude secondary
// summaries, inferred votes and surrounding jurisdictions.
import {promisify} from 'node:util'
import {gzip} from 'node:zlib'
import {commons} from './archive.js'
import {atlantaMeetingsPath,atlantaUpcomingPath,atlantaOrdinancesPath} from './georgiaCommons.js'
import {createFeed,meetingRecords,readCityDocument} from './publicFeeds.js'

const ordinance=/^\d{2}-O-\d{4}$/
const legiFile=/^https:\/\/atlantacityga\.iqm2\.com\/Citizens\/Detail_LegiFile\.aspx\?ID=\d+$/
const isDate=d=>typeof d==='string'&&/^20\d\d-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d
const plain=s=>typeof s==='string'?s.replace(/\s+/g,' ').trim():''
function requireRecord(test){
  if(!test)throw Error('Atlanta source could not be verified')
}

function ordinanceRow(result){
  const item=result?.item
  const ref=item?.number
  const title=plain(item?.title)
  const status=plain(item?.status)
  requireRecord(typeof ref==='string'&&ordinance.test(ref)&&item.id==='ordinance:city:atlanta/'+ref.toLowerCase()&&
    result.id===item.id&&result.doc_type==='ordinance'&&result.level==='municipal'&&result.body==='atlanta-city-council'&&
    result.jurisdiction==='city:atlanta'&&item.jurisdiction_id==='city:atlanta'&&item.body_id==='atlanta-city-council'&&
    item.place?.id==='city:atlanta'&&item.doc_type==='ordinance'&&legiFile.test(item.portal_url)&&title&&title.length<=6000&&
    status.length<=160&&(!item.status_date||isDate(item.status_date))&&isDate(item.date_filed))
  return {ref,title,status:status||null,filed:item.date_filed,date:item.status_date||item.date_filed,
    statusDate:item.status_date||null,url:item.portal_url}
}

export async function atlantaOrdinances(load=commons){
  const rows=new Map()
  const cursors=new Set()
  let cursor='',total
  // A moving or interrupted page boundary must never replace a complete index.
  for(let page=0;page<12;page++){
    const data=await load(atlantaOrdinancesPath+(cursor?'&cursor='+cursor:''))
    if(!page)total=data?.total
    requireRecord(Number.isInteger(total)&&total>0&&data?.total===total&&
      Array.isArray(data.results)&&data.results.length>0&&data.results.length<=200)
    for(const result of data.results){
      const row=ordinanceRow(result)
      requireRecord(!rows.has(row.ref))
      rows.set(row.ref,row)
    }
    cursor=data.next_cursor
    if(!cursor){
      requireRecord(rows.size===total)
      return [...rows.values()].sort((a,b)=>b.date.localeCompare(a.date)||b.ref.localeCompare(a.ref))
    }
    requireRecord(typeof cursor==='string'&&/^[a-zA-Z0-9_.=-]{1,1200}$/.test(cursor)&&!cursors.has(cursor))
    cursors.add(cursor)
  }
  throw Error('Atlanta index exceeds page limit')
}

export async function ordinanceText(index,ref,load=commons){
  if(!ordinance.test(ref))return null
  const row=index.records.find(x=>x.ref===ref)
  if(!row)return null
  const id='ordinance:city:atlanta/'+ref.toLowerCase()
  const doc=await load('documents/'+id)
  requireRecord(doc?.id===id&&doc.number===ref&&doc.doc_type==='ordinance'&&doc.level==='municipal'&&
    doc.body_id==='atlanta-city-council'&&doc.jurisdiction_id==='city:atlanta'&&doc.source_url===row.url&&
    legiFile.test(doc.source_url))
  const files=[]
  for(const a of Array.isArray(doc.attachments)?doc.attachments.slice(0,40):[]){
    if(!/^https:\/\/atlantacityga\.iqm2\.com\/Citizens\/FileOpen\.aspx\?Type=(?:4|30)&ID=\d+$/i.test(a?.url))continue
    files.push({name:plain(a.name).slice(0,180)||'Attachment',url:a.url})
  }
  const text=doc.has_text===true&&typeof doc.text==='string'&&doc.text.length<=1200000?doc.text:null
  requireRecord(!!text?.trim()||files.length)
  return {ref,source:doc.source_url,text,files}
}

// A reference in the middle of a paragraph isn't a separate legislative item.
// Show excerpts of numbered entries only and leave results to the full minutes.
export function meetingItems(row,kind,doc){
  const items=new Map()
  const headings=[...doc.text.matchAll(/^[ \t]*(\d{2}-([OR])-\d{4})[ \t]+\(\d{1,4}\)[ \t]*[-–* \t]*/gm)]
  for(const [i,h] of headings.entries()){
    const ref=h[1]
    const text=doc.text.slice(h.index+h[0].length,Math.min(headings[i+1]?.index??Infinity,h.index+1600))
    const title=plain(text.split(/\bRESULT:|(?:AND )?FOR OTHER PURPOSES\./i)[0])
    const label=h[2]==='O'?'ORDINANCE':'RESOLUTION'
    if(items.has(ref)||!new RegExp('^(?:AN? |THE )?(?:[A-Z/-]+ ){0,6}'+label+'\\b','i').test(title))continue
    items.set(ref,{ref,title:title.length>520?title.slice(0,520)+'…':title,
      date:row.date,meetingId:row.id,body:row.title,url:row.links[kind]})
  }
  return [...items.values()]
}

export async function atlantaMeetingItems(kind,load=commons){
  const upcoming=kind==='agenda'
  const list=meetingRecords(await load(upcoming?atlantaUpcomingPath:atlantaMeetingsPath),upcoming)
  const records=[]
  const bodies=new Set()
  for(const row of list){
    const body=row.id.split('/')[1]
    if(!row.links[kind]||bodies.has(body))continue
    bodies.add(body)
    records.push(row)
    if(records.length===8)break
  }
  if(!upcoming)requireRecord(records.length>0)
  const meetings={upcoming:{records:[]},recent:{records}}
  const items=[]
  // Limit concurrent reads to two. Other Commons consumers share this cache.
  for(let i=0;i<records.length;i+=2){
    const groups=await Promise.all(records.slice(i,i+2).map(async row=>
      meetingItems(row,kind,await readCityDocument(meetings,kind,row.id,load))))
    items.push(...groups.flat())
  }
  return items
}

const sources={
  ordinances:()=>atlantaOrdinances(),
  minutes:()=>atlantaMeetingItems('minutes'),
  agenda:()=>atlantaMeetingItems('agenda')
}
const feed=createFeed(sources,async()=>({}))
const zip=promisify(gzip)
const compressed=new WeakMap()
export async function serveAtlantaCouncil(req,res,url,env=process.env){
  const keys=[...url.searchParams.keys()]
  const ref=url.searchParams.get('ordinance')
  if(req.method!=='GET'||env.VITE_MUNICIPAL_ENABLED==='false'||env.VITE_PULSE_2==='false'||env.PULSE_OFFLINE==='true'||
    (keys.length&&!(keys.length===1&&ordinance.test(ref)))){
    res.writeHead(404).end()
    return
  }
  try{
    const index=await feed()
    const data=ref?await ordinanceText(index.ordinances,ref):index
    if(!data){res.writeHead(404).end();return}
    const headers={'Content-Type':'application/json','Cache-Control':'public, max-age=120','X-Content-Type-Options':'nosniff','Vary':'Accept-Encoding'}
    let body
    if(req.headers?.['accept-encoding']?.split(',').some(x=>x.trim()==='gzip')){
      if(!compressed.has(data))compressed.set(data,zip(JSON.stringify(data),{level:4}))
      body=await compressed.get(data)
      headers['Content-Encoding']='gzip'
    }else body=JSON.stringify(data)
    res.writeHead(200,headers)
    res.end(body)
  }catch{res.writeHead(503).end()}
}
