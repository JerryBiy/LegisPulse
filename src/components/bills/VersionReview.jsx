import {useState,useEffect} from 'react'
import {useQuery} from '@tanstack/react-query'
import {Link} from 'react-router-dom'
import {useWorkspace} from '@/lib/WorkspaceContext'
import {supabase} from '@/lib/supabase'
import {safeSource} from '@/lib/legivoEvidence'

function Pair({row}) {
  const {selected:s}=useWorkspace()
  const [delta,setDelta]=useState(null)
  const {data,isLoading,isError}=useQuery({
    queryKey:['version-pair',s.state,s.session_id,row.previous_id,row.current_id],
    queryFn:async()=>{
      const {data,error}=await supabase.from('research_versions')
        .select('id,bill_number,lc,issued,source_url,chamber,content,external_id,checksum')
        .eq('state',s.state).eq('session_id',s.session_id).eq('bill_number',row.bill_number)
        .in('id',[row.previous_id,row.current_id])
      if(error)throw error
      const pair=[row.previous_id,row.current_id].map(id=>data.find(v=>v.id===id))
      if(!pair.every(v=>v?.content && v.bill_number===row.bill_number))throw Error('Missing text')
      return pair
    }
  })
  const ordered=row.outcome==='changed'
  useEffect(()=>{
    if(!data || !ordered)return
    const [previous,current]=data.map(d=>d.content)
    if(previous.length+current.length>400000){setDelta(false);return}
    const worker=new Worker(new URL('../../services/compare.worker.js',import.meta.url),{type:'module'})
    const stop=()=>{worker.terminate();setDelta(false)}
    const timer=window.setTimeout(stop,4500)
    worker.onerror=()=>{clearTimeout(timer);stop()}
    worker.onmessage=e=>{clearTimeout(timer);setDelta(e.data.length<12000?e.data:false);worker.terminate()}
    worker.postMessage({previous,current})
    return ()=>{clearTimeout(timer);worker.terminate()}
  },[data,ordered])
  if(isLoading)return <p role="status">Retrieving both texts…</p>
  if(isError || !data)return <p role="alert">Both source texts are required. Comparison unavailable.</p>
  return <div className="mt-3 space-y-3 text-sm">
    <p>{!ordered?'Date or sequence is ambiguous. Verify both records before inferring a change.':delta===false?
      'Highlighting unavailable for this document size or complexity. Review the originals.':delta?
      'Removed text is struck through. Insertions are underlined. Check formatting against the originals.':'Comparing extracted text…'}</p>
    <div className="grid gap-4 lg:grid-cols-2">{data.map((v,i)=><article key={v.id} className="min-w-0 rounded-lg border bg-white p-3">
      <p className="font-semibold">{ordered?(i?'Current':'Previous'):'Document '+(i+1)} · {v.lc||'LC unavailable'} · {v.issued||'Date unknown'}</p>
      <p className="mb-2 break-words">{v.chamber} · {v.external_id} · {safeSource(v.source_url)&&<a className="text-blue-800 underline" href={safeSource(v.source_url)} target="_blank" rel="noopener noreferrer">Original</a>}
        {' · '}<Link className="text-blue-800 underline" to={'/Knowledge?bill='+row.bill_number+'&version='+v.id}>Source details</Link></p>
      <div tabIndex={0} className="max-h-80 overflow-auto whitespace-pre-wrap break-words leading-relaxed">
        {delta?delta.map(([op,body],key)=>op===0?body:op===1?(i?<ins key={key} className="bg-emerald-100">{body}</ins>:null):
          (i?null:<del key={key} className="bg-red-100">{body}</del>)):v.content}
      </div>
    </article>)}</div>
    <Link className="inline-block font-semibold text-blue-800 underline" to={'/Legivo?intent=compare&bill='+row.bill_number+'&sessionId='+s.session_id}>Prepare a version brief</Link>
  </div>
}

export default function VersionReview({bills}){
  const {selected:s}=useWorkspace()
  const [open,setOpen]=useState('')
  const numbers=Array.from(new Set(bills.map(b=>b.bill_number).filter(Boolean))).sort()
  const {data=[],isError,isLoading,refetch}=useQuery({
    queryKey:['tracked-versions',s.state,s.session_id,s.team_id,numbers],
    enabled:numbers.length>0 && import.meta.env.VITE_PULSE_2!=='false',
    staleTime:60000, refetchInterval:180000,
    queryFn:async()=>{
      const result=[]
      for(let i=0;i<numbers.length;i+=250){
        const {data,error}=await supabase.rpc('pulse_version_changes',{p_bills:numbers.slice(i,i+250)})
        if(error)throw error
        result.push(...data)
      }
      return result
    }
  })
  if(!numbers.length || import.meta.env.VITE_PULSE_2==='false')return null
  return <section aria-label="Version review" className="my-3 rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-800">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-semibold">Version review · {numbers.length} tracked here</h2>
      <Link to="/Knowledge" className="text-blue-800 underline">Check source coverage</Link>
    </div>
    {isLoading?<p role="status">Checking available texts…</p>:isError?<button onClick={()=>refetch()}>Version service unavailable. Retry</button>:
    !data.length?<p className="text-slate-600">No comparable text pairs available. Earlier LC alerts are listed separately.</p>:data.map(row=>{
      const key=row.previous_id+row.current_id
      return <div className="mt-2 border-t pt-2" key={key}>
        <button className="flex w-full flex-wrap items-center gap-2 text-left" aria-expanded={open===key} onClick={()=>setOpen(open===key?'':key)}>
          <strong>{row.bill_number}</strong>
          <span className="rounded bg-amber-100 px-2 py-1 text-xs font-bold text-amber-950">{row.outcome==='changed'?'CHANGE':'REVIEW'}</span>
          <span>{row.previous_lc||'Unknown LC'} {row.outcome==='changed'?'→':'/'} {row.current_lc||'Unknown LC'}</span>
          <span className="ml-auto text-blue-800 underline">{open===key?'Close':'Compare texts'}</span>
        </button>
        {open===key&&<Pair row={row}/>}
      </div>
    })}
  </section>
}
