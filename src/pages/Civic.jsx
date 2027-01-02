import {useMemo,useState} from 'react'
import {useQuery,useQueryClient} from '@tanstack/react-query'
import {Link,useSearchParams} from 'react-router-dom'
import {ArrowUpRight,Landmark} from 'lucide-react'
import {supabase} from '@/lib/supabase'
import {useWorkspace} from '@/lib/WorkspaceContext'
import {useWorkflows} from '@/lib/workflows'
import {safeSource} from '@/lib/legivoEvidence'
import {actionClass,fieldClass,linkClass} from '@/lib/legivo'
import {usePublicFeed} from '@/lib/usePublicFeed'
import {georgiaDate} from '@/lib/publicFeeds'
import meetings from '@/data/atlantaMeetings.json'
import {civicRows,councilRows,filterCityRows,meetingRows,lenses,mergeAtlantaSnapshot,questionFor} from '@/lib/civic'
import AtlantaOrdinance from '@/components/AtlantaOrdinance'
import {pastSession,sessionCaption} from '@/components/experience/priorities'
import saved from '@/data/atlanta.json'

const kinds={meeting:'Meetings',activity:'Council activity',agenda:'Agendas',ordinance:'Ordinances',budget:'Budgets',resolution:'Resolutions',notice:'Press releases',all:'All records'}
const card='min-w-0 rounded-xl border border-slate-200 bg-white p-5'
function showItem(node){
  if(node?.parentElement)node.parentElement.scrollTop=node.offsetTop-node.parentElement.offsetTop
}
function Source({url,children}){
  return safeSource(url)?<a className={linkClass} href={url} target="_blank" rel="noopener noreferrer">{children}<ArrowUpRight size={14}/></a>:null
}
function MeetingEvidence({row}){
  const [kind,setKind]=useState('')
  const source=row.links[kind]
  const meetingId=row.meetingId||row.id
  const document=useQuery({
    queryKey:['city-document',meetingId,kind,source],enabled:!!source,retry:false,staleTime:900000,
    queryFn:async({signal})=>{
      const r=await fetch('/api/civic/atlanta/documents/'+kind+'/'+meetingId,{signal})
      if(!r.ok)throw Error('City document unavailable')
      const data=await r.json()
      if(data.id!==kind+':'+meetingId||data.source!==source||typeof data.text!=='string'||!data.text.trim())throw Error('Source changed')
      return data.text
    }
  })
  const index=row.meetingId&&document.data?document.data.indexOf(row.ref+' ('):-1
  return <div className="min-w-0 space-y-2">
    <p className="text-xs font-semibold text-teal-800">{row.meetingId&&row.ref+' · '+row.body+' · '+row.channel+' · '}{row.upcoming&&'Scheduled · '}{row.date}{row.time&&' · '+row.time+' ET'}</p>
    <h3 className={'break-words font-semibold '+(row.meetingId&&!kind?'line-clamp-3':'')}>{row.title}</h3>
    <div className="flex flex-wrap gap-x-4 gap-y-2">
      {['agenda','minutes'].map(k=>row.links[k]&&<button key={k} type="button" aria-expanded={kind===k}
        onClick={()=>setKind(kind===k?'':k)} className={linkClass}>{kind===k?'Close ':'Read '}{k}</button>)}
      {row.links.video&&<Source url={row.links.video}>Recording</Source>}
      {row.links.packet&&<Source url={row.links.packet}>Packet</Source>}
    </div>
    {source&&<div className="space-y-2 rounded-lg bg-slate-50 p-3">
      <p className="text-xs text-slate-600">Extracted by Georgia Commons. Check formatting and votes against the <Source url={source}>city {kind}</Source>.</p>
      {document.isLoading?<p role="status">Opening {kind}…</p>:document.isError?
        <p role="alert">Text unavailable. <button className={linkClass} onClick={()=>document.refetch()}>Retry</button></p>:
        <pre tabIndex={0} aria-label={'Atlanta '+kind} className="max-h-96 overflow-y-auto whitespace-pre-wrap break-words font-sans text-sm leading-relaxed">
          {index<0?document.data:<>{document.data.slice(0,index)}<mark ref={showItem}>{row.ref}</mark>{document.data.slice(index+row.ref.length)}</>}
        </pre>}
    </div>}
    <p className="text-xs text-slate-600">{row.available?'Index checked ':'Saved index · '}{row.checked.slice(0,10)} · Georgia Commons</p>
  </div>
}
function Evidence({row}){
  if(row.channel==='ordinances')return <AtlantaOrdinance key={row.id} row={row}/>
  if(row.kind==='meeting'||row.meetingId)return <MeetingEvidence key={row.id} row={row}/>
  return <div className="min-w-0 space-y-1">
    <p className="text-xs font-semibold text-slate-600">{row.ref} {row.date&&(row.kind==='agenda'?' · Scheduled ':' · Published ')+row.date}</p>
    <h3 className="break-words font-semibold">{row.title}</h3>
    {row.note&&<p>{row.note}</p>}
    <Source url={row.url}>{row.kind==='budget'?'Budget PDF':row.kind==='agenda'?'Meeting portal':'City source'}</Source>
    {row.url!==row.source && <span className="ml-3"><Source url={row.source}>Index</Source></span>}
    <p className="text-xs text-slate-600">{!row.available?'Saved copy · ':''}Source checked {row.checked?.slice(0,10)}</p>
  </div>
}
export default function Civic(){
  const {selected,team,sessions,change}=useWorkspace()
  const [params,setParams]=useSearchParams()
  const mode=params.get('view')||'mayor'
  const lens=Object.hasOwn(lenses,mode)?lenses[mode]:null
  const [filter,setFilter]=useState('')
  const [limit,setLimit]=useState(12)
  const [term,setTerm]=useState('')
  const [pair,setPair]=useState([])
  const [item,setItem]=useState('')
  const [status,setStatus]=useState('')
  const wf=useWorkflows()
  const client=useQueryClient()
  const {data,isError,isLoading,refetch}=useQuery({queryKey:['atlanta-public'],staleTime:900000,refetchInterval:900000,retry:false,queryFn:async({signal,queryKey})=>{
    const r=await fetch('/api/civic/atlanta',{signal})
    if(!r.ok)throw Error('City refresh unavailable')
    return mergeAtlantaSnapshot(client.getQueryData(queryKey)||saved,await r.json())
  }})
  const calendar=usePublicFeed('/api/civic/atlanta/meetings',meetings)
  const council=useQuery({
    queryKey:['atlanta-council'],staleTime:900000,refetchInterval:900000,retry:false,
    queryFn:async({signal})=>{
      const r=await fetch('/api/civic/atlanta/council',{signal})
      if(!r.ok)throw Error('Council feed unavailable')
      return r.json()
    }
  })
  const activity=useMemo(()=>councilRows(council.data,council.isError),[council.data,council.isError])
  const state=useQuery({queryKey:['city-state',selected.state,selected.session_id],queryFn:async()=>{
    const {data,error}=await supabase.rpc('atlanta_state_items',{p_session:selected.session_id})
    if(error)throw error
    return data
  }})
  if(!lens||selected.state!=='GA'||(params.get('city')||'atlanta').toLowerCase()!=='atlanta')return <p className={card}>
    This pilot covers Atlanta, Georgia only. <Link className={linkClass} to="/Civic">Open Atlanta</Link></p>
  const snapshot=!data||isError?mergeAtlantaSnapshot(data||saved,null):data
  const sources=Object.values(snapshot)
  const verified=sources.filter(s=>s.available).length
  const calendarRows=meetingRows(calendar.sources,georgiaDate(Date.now()))
  const rows=[...calendarRows,...activity,...civicRows(snapshot)]
  const kind=filter||(params.has('view')?lens.tab:'meeting')
  const visible=filterCityRows(rows,kind,term)
  const feeds=kind==='agenda'?['agenda']:kind==='resolution'?['minutes','agenda']:['ordinances','minutes','agenda']
  const failed=feeds.filter(f=>council.isError||!council.data?.[f]?.available)
  const compared=pair.map(id=>rows.find(r=>r.id===id)).filter(Boolean)
  const handleMode=view=>{setParams({view});setFilter('');setLimit(12);setPair([]);setTerm('');setStatus('')}
  const chosen=state.data?.find(b=>b.bill_number===item)||state.data?.[0]
  const current=sessions.find(s=>s.session_id===selected.session_id)
  const option=sessions.find(s=>s.bill_count>0&&!s.special&&s.session_id!==selected.session_id)
  const createTask=async(row)=>{
    setStatus('')
    try{
      await wf.act('task',{title:(lens.action+' · Atlanta · '+row.ref+' · '+row.title).slice(0,180),shared:false})
      setStatus('Private task saved in the selected workspace.')
    }catch(error){setStatus(error.message)}
  }
  return <main className="mx-auto max-w-7xl space-y-5 p-4 text-sm text-slate-900 sm:p-6">
    <header className="flex flex-col gap-4 rounded-xl bg-slate-900 sm:flex-row sm:items-center sm:justify-between p-6 text-white">
      <div className="min-w-0 flex-1"><span className="flex items-center gap-2 text-xs font-semibold uppercase tracking-widest text-teal-200"><Landmark size={18}/>Municipal pilot</span>
        <h1 className="mt-2 text-3xl font-semibold">Atlanta, Georgia</h1>
        <p className="mt-2 text-slate-200">{lens.priority}</p></div>
      <label className="max-w-full">View priorities
        <select value={mode} className={fieldClass} onChange={e=>handleMode(e.target.value)}>
          {Object.entries(lenses).map(([key,v])=><option key={key} value={key}>{v.name}</option>)}
        </select>
      </label>
    </header>
    <p className="text-slate-600">Access stays with {team?.name||'your personal workspace'}. Views only change priorities. Municipal records are public. Private follow-ups use the selected Georgia session.</p>
    {mode==='affairs'&&!team&&<p role="status" className="rounded-lg bg-amber-50 p-3">Switch to an authorized client workspace to create a client follow-up. No client documents are loaded here.</p>}
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
      <section className={card}>
        <h2 className="text-lg font-semibold">City records</h2>
        <div className="mt-2 space-y-2 text-sm">
          {(kind==='meeting'||kind==='all')&&<div className="space-y-1">
            <p role="status">{calendar.isLoading?'Checking Atlanta meetings…':
              [calendar.sources.recent.available?'Recent meetings updated.':'Recent meetings from a saved copy.',
              calendar.sources.upcoming.available?(calendarRows.some(r=>r.upcoming)?'Upcoming calendar checked.':'No upcoming agendas indexed.'):'Upcoming calendar from a saved copy.'].join(' ')}
              {calendar.isError&&<button className="ml-2 underline" onClick={()=>calendar.refetch()}>Retry</button>}
            </p>
            <p className="text-slate-600">Agendas and minutes via <Source url="https://georgiacommons.org/cities/atlanta/meetings">Georgia Commons</Source>. Confirm dates with the city.</p>
          </div>}
          {kind!=='meeting'&&kind!=='notice'&&<div className="space-y-1 text-slate-600">
            <p role="status">{council.isLoading?'Checking Atlanta council records…':
              failed.length?'Could not refresh '+failed.join(', ')+'. Check the date on each entry.':
              'Council index checked via Georgia Commons. Check the minutes for votes.'}
              {council.isError&&<button className="ml-2 underline" onClick={()=>council.refetch()}>Retry</button>}
            </p>
            {kind==='budget'&&<details className="rounded-lg bg-slate-50 p-3">
              <summary className="cursor-pointer font-medium">{snapshot.budget.available?'City budget books':'Saved budget book links'} · {snapshot.budget.checked.slice(0,10)}</summary>
              <div className="mt-2 flex flex-wrap gap-3">
                {snapshot.budget.records.map(r=><Source key={r.url} url={r.url}>{r.title}</Source>)}
              </div>
            </details>}
          </div>}
          {(kind==='all'||kind==='notice')&&<p role="status" className="text-slate-600">
            {isLoading?'Checking city pages…':kind==='notice'?
              (snapshot.releases.available?'City press office checked.':'Saved press releases · '+snapshot.releases.checked.slice(0,10)+'. See Council activity for recent items.'):
              verified===sources.length?'City pages checked.':'Some city pages show saved copies. Check individual dates.'}
            {isError&&<button className="ml-2 underline" onClick={()=>refetch()}>Retry</button>}
          </p>}
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            <Source url={saved.agendas.source}>Council agendas</Source>
            <Source url={saved.minutes.source}>Minutes portal</Source>
            <Source url={saved.releases.source}>Council news</Source>
            <Source url={saved.budget.source}>City budgets</Source>
          </div>
        </div>
        <label className="mt-3 block">Search within this category
          <input className={fieldClass} type="search" placeholder={kind==='meeting'?'Committee or date':'Number or keyword'} value={term} onChange={e=>{setTerm(e.target.value);setLimit(12)}}/></label>
        <div className="my-4 flex flex-wrap gap-2">{Object.entries(kinds).map(([k,v])=>
          <button key={k} aria-pressed={kind===k} onClick={()=>{setFilter(k);setTerm('');setLimit(12)}} className={'rounded-md px-3 py-2 font-medium '+(kind===k?'bg-teal-800 text-white':'bg-slate-100 hover:bg-slate-200')}>{v}</button>)}</div>
        <p role="status">{status} {status.startsWith('Private')&&<Link to="/Workspace" className={linkClass}>Open tasks</Link>}</p>
        {compared.length>0&&<div className="my-4 space-y-3 rounded-lg bg-slate-50 p-4">
          <h3 className="font-semibold">{compared.length===1?'Select one more public record':'Compare public records'}</h3>
          <div className="grid gap-4 sm:grid-cols-2">{compared.map(r=><Evidence key={r.id} row={r}/>)}</div>
          {compared.length===2&&<p>{compared[0].ref===compared[1].ref?'Same reference. Compare the dates and the stated actions.':'Different references. Check relevance before drawing a connection.'} This compares published descriptions only.</p>}
          <button className={linkClass} onClick={()=>setPair([])}>Clear comparison</button>
        </div>}
        {!visible.length&&!council.isLoading&&<p role="status">No matching city records in this category.</p>}
        {visible.length>0&&<p className="text-xs text-slate-600">Showing {Math.min(visible.length,limit)} of {visible.length} entries</p>}
        <ul className="divide-y">{visible.slice(0,limit).map(row=><li key={row.id} className="space-y-3 py-4">
          <Evidence row={row}/>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-2"><input type="checkbox" checked={pair.includes(row.id)} disabled={!pair.includes(row.id)&&compared.length>=2}
              onChange={e=>setPair(e.target.checked?[...compared.map(r=>r.id),row.id]:pair.filter(x=>x!==row.id))}/>Compare</label>
            <button className={linkClass} disabled={wf.pending||(mode==='affairs'&&!team)} onClick={()=>createTask(row)}>+ {lens.action}</button>
          </div>
        </li>)}</ul>
        {visible.length>limit&&<button className={linkClass} onClick={()=>setLimit(limit+12)}>Show more entries</button>}
      </section>
      <aside className="min-w-0 space-y-5">
        <section className={card+' space-y-3'}>
          <h2 className="text-lg font-semibold">State impact review</h2>
          <p className="text-slate-600">{pastSession(current)&&'Past session · '}{sessionCaption(current)} · Up to 60 title matches. Verify applicability and effective dates.</p>
          {state.isLoading?<p>Checking Georgia titles…</p>:state.isError?<button onClick={()=>state.refetch()}>State archive unavailable. Retry</button>:!chosen?
            <div className="space-y-3"><p>No matching archived titles in this session.</p>{option&&<button className={linkClass} onClick={()=>change({p_session:option.session_id})}>Switch to {option.session_name}</button>}</div>:
            <>
              <label className="block">Matching Georgia bills
                <select className={fieldClass} value={chosen.bill_number} onChange={e=>setItem(e.target.value)}>{state.data.map(b=><option key={b.bill_number} value={b.bill_number}>{b.bill_number} · {b.reason}</option>)}</select>
              </label>
              <h3 className="break-words font-semibold">{chosen.title}</h3>
              <p>{chosen.last_action && chosen.last_action+" · "}Archive {chosen.checked?.slice(0,10)}</p>
              <Source url={chosen.source_url}>State bill record</Source>
              <p className="rounded-lg bg-teal-50 p-3"><strong>Question for review</strong><br/>{questionFor(chosen)}</p>
              <p>Local evidence to check</p>
              {rows.length>0?<Evidence row={compared[0]||rows.find(r=>r.kind==='ordinance')||rows[0]}/>:<p>No city records available.</p>}
              <p className="text-xs text-slate-600">Select a city record with Compare to change this reference. The connection is a hypothesis. Legivo receives the Georgia bill only.</p>
              <div className="flex flex-wrap gap-3">
                <Link className={actionClass} to={'/Legivo?intent=brief&sessionId='+selected.session_id+'&bill='+chosen.bill_number}>Brief with Legivo</Link>
                <Link className={linkClass} to={'/Dashboard?bill='+chosen.bill_number+'&session='+selected.session_id}>Inspect bill</Link>
              </div>
            </>}
        </section>
        <section className={card+' space-y-2'}>
          <h2 className="text-lg font-semibold">Coverage</h2>
          <p>Ordinance statuses reflect the city portal. Confirm enactment and effective dates with the city. Council activity includes numbered entries from the latest minutes and next agenda indexed for up to eight council bodies.</p>
          <p>Georgia Commons indexes refresh every 15 minutes while open. Original press releases and budget books rely on separate city pages. Saved copies show their last check.</p>
          <Source url="https://citycouncil.atlantaga.gov/legislation">Council legislation directory</Source>
        </section>
      </aside>
    </div>
  </main>
}
