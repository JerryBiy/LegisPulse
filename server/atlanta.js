// Public city records only. No user input, session data or provider credentials.
import {parse} from 'parse5'
import {createHash} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {readFile,writeFile} from 'node:fs/promises'
const council='https://citycouncil.atlantaga.gov'
const city='https://www.atlantaga.gov'
const sources={
  agendas:council+'/standing-committees/meeting-agendas/agenda',
  budget:city+'/government/departments/finance/office-of-budget-and-fiscal-policy',
  releases:council+'/council-divisions/council-communications/press-releases',
  proposal:council+'/Home/Components/News/News/4562/175',
  action:council+'/Home/Components/News/News/4564/',
  dataCenters:council+'/Home/Components/News/News/4634/175',
  minutes:council+'/legislation/city-council-meeting-minutes'
}
const artifact=new URL('../src/data/atlanta.json',import.meta.url)
const digest=obj=>createHash('sha256').update(JSON.stringify(obj)).digest('hex')
const attr=(node,name)=>node.attrs?.find(a=>a.name===name)?.value||''
function find(root,name){
  const result=[]
  function visit(n){
    if(n.tagName===name)result.push(n)
    if(!['script','style','noscript','iframe'].includes(n.tagName))n.childNodes?.forEach(visit)
  }
  visit(root)
  return result
}
export function plain(node){
  if(!node || ['script','style','iframe'].includes(node.tagName))return ''
  if(node.nodeName==='#text')return node.value
  return (node.childNodes||[]).map(plain).join(' ').replace(/\s+/g,' ').trim()
}
const toDate=raw=>{
  const date=new Date(raw+' 00:00:00 UTC')
  return Number.isFinite(date.getTime())?date.toISOString().slice(0,10):null
}
export function adaptAtlanta(key,html){
  if(!Object.hasOwn(sources,key))throw Error('Unsupported source')
  const root=parse(html)
  const records=[]
  const source=sources[key]
  if(key==='budget'){
    for(const table of find(root,'table')){
      const rows=find(table,'tr')
      if(!/Fiscal Year Proposed Budget Adopted Budget/i.test(plain(rows[0])))continue
      for(const row of rows.slice(1)){
        const [year,...cells]=find(row,'td')
        if(!/^20\d\d$/.test(plain(year))||Number(plain(year))<2025)continue
        for(const [index,cell] of cells.slice(0,2).entries()){
          const url=new URL(attr(find(cell,'a')[0]||{},'href'),city)
          if(url.origin!==city||!/^\/home\/showpublisheddocument\/\d+(\/\d+)?$/i.test(url.pathname))continue
          records.push({kind:'budget',title:'FY '+plain(year)+(index?' adopted budget':' proposed budget'),ref:'FY'+plain(year),url:city+url.pathname})
        }
      }
    }
  }else if(key==='agendas'){
    for(const a of find(root,'a')){
      const match=attr(a,'href').match(/^https:\/\/atlantacityga\.iqm2\.com\/Citizens\/Detail_Meeting\.aspx\?ID=(\d+)$/i)
      const label=plain(a).match(/^(.{3,105}?)\s*[-–]\s*([A-Za-z]+\.? \d{1,2}, \d{4})$/)
      if(!match||!label||!toDate(label[2]))continue
      records.push({kind:'agenda',title:label[1],date:toDate(label[2]),ref:'Meeting '+match[1],url:attr(a,'href')})
    }
  }else if(key==='releases'){
    for(const a of find(root,'a')){
      const path=attr(a,'href').match(/^(\/Home\/Components\/News\/News\/(\d+)\/175)(?:\?.*)?$/)
      const stamp=attr(a,'aria-label').match(/published on (\d{2}\/\d{2}\/\d{4})/)
      const title=plain(a)
      if(!path||!stamp||!title||title.length>260||!toDate(stamp[1]))continue
      records.push({kind:'notice',date:toDate(stamp[1]),title,ref:'Release '+path[2],url:council+path[1]})
    }
  }else if(key==='minutes'){
    if(!find(root,'iframe').some(n=>attr(n,'src')==='https://atlantacityga.iqm2.com/Citizens/Calendar.aspx?Frame=Yes'))throw Error('Minutes directory changed')
    records.push({kind:'directory',title:'Full Council and committee minutes',ref:'Meeting portal only',url:source})
  }else{
    const body=plain(root).split('Post Date:').at(-1).trim()
    const date=toDate(body.slice(0,10))
    // Exact source checks for reviewed facts. Never infer passage from the agenda.
    if(['proposal','action'].includes(key)){
      const adopted=key==='action'
      if(date!==(adopted?'2026-06-15':'2026-06-12')||!body.includes('26-O-1236')||
          !body.includes('$994.6 million')||!body.includes('Fiscal Year 2027')||
          !body.includes(adopted?'approved the adoption':'will consider the adoption'))throw Error('Budget evidence changed')
      records.push({kind:'ordinance',date,ref:'26-O-1236',url:source,
        title:adopted?'Council approved the FY 2027 budget':'FY 2027 budget listed for June 15 consideration',
        note:'The city reported about $994.6 million in its general fund. The fiscal year began July 1, 2026.'})
    }else if(key==='dataCenters'&&date==='2026-08-14'&&body.includes('26-R-3853')&&body.includes('Data Center Task Force')){
      records.push({kind:'resolution',date,ref:'26-R-3853',url:source,title:'Data center task force proposed for the August 17 agenda',note:'The proposal called for public meetings and recommendations on regulation. Final disposition has not been verified.'})
    }
  }
  if(!records.length)throw Error('No validated records')
  return records
}
async function getHtml(source){
  const response=await fetch(source,{redirect:'error',signal:AbortSignal.timeout(10000)})
  if(!response.ok||!response.headers.get('content-type')?.includes('text/html'))throw Error('Source unavailable')
  const chunks=[]
  let size=0
  for await(const part of response.body){
    size+=part.length
    if(size>2000000)throw Error('Response too large')
    chunks.push(part)
  }
  return Buffer.concat(chunks).toString('utf8')
}
const hour=3600000
const retryAfter=15*60000
export async function refreshAtlanta(previous={},load=getHtml,reuseFresh=false){
  return Object.fromEntries(await Promise.all(Object.entries(sources).map(async([key,source])=>{
    const last=previous[key]
    // A failed source can retry without rechecking the successful ones.
    if(reuseFresh&&last?.available&&Date.now()-Date.parse(last.checked)<hour)return [key,last]
    try{
      const records=adaptAtlanta(key,await load(source))
      const checksum=digest(records)
      return [key,{source,records,checksum,checked:new Date().toISOString(),available:true,
        prior:last?.checksum && last.checksum!==checksum ? {checksum:last.checksum,checked:last.checked}:last?.prior}]
    }catch{
      return [key,{source,records:[],...last,available:false}]
    }
  })))
}
let cache,next=0,pending
export async function serveAtlanta(req,res,env=process.env){
  if(req.method!=='GET'||env.VITE_MUNICIPAL_ENABLED==='false'||env.VITE_PULSE_2==='false'){
    res.writeHead(404);res.end();return
  }
  try{
    if(!pending&&Date.now()>=next){
      pending=(async()=>{
        const last=cache||JSON.parse(await readFile(artifact,'utf8'))
        cache=env.PULSE_OFFLINE==='true'
          ?Object.fromEntries(Object.entries(last).map(([k,item])=>[k,{...item,available:false}]))
          :await refreshAtlanta(last,getHtml,Boolean(cache))
        next=Date.now()+(Object.values(cache).every(item=>item.available)?hour:retryAfter)
      })().finally(()=>{pending=null})
    }
    if(pending)await pending
    res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'public, max-age=900','X-Content-Type-Options':'nosniff'})
    res.end(JSON.stringify(cache))
  }catch{res.writeHead(503);res.end()}
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const data=await refreshAtlanta(await readFile(artifact,'utf8').then(JSON.parse,()=>({})))
  for(const [key,x] of Object.entries(data))console.log(key,x.available,x.records.length)
  if(Object.values(data).some(x=>!x.available))process.exitCode=1
  else if(process.argv.includes('--write'))await writeFile(artifact,JSON.stringify(data,null,2)+'\n')
}
