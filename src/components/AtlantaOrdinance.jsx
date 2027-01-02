import {useState} from 'react'
import {useQuery} from '@tanstack/react-query'
import {ArrowUpRight} from 'lucide-react'
import {annualBudget} from '@/lib/civic'
import {linkClass} from '@/lib/legivo'

export default function AtlantaOrdinance({row}){
  const [open,setOpen]=useState(false)
  const details=useQuery({
    queryKey:['atlanta-ordinance',row.ref,row.url,row.date],enabled:open,retry:false,staleTime:900000,
    queryFn:async({signal})=>{
      const r=await fetch('/api/civic/atlanta/council?ordinance='+encodeURIComponent(row.ref),{signal})
      if(!r.ok)throw Error('Record unavailable')
      const data=await r.json()
      if(data.ref!==row.ref||data.source!==row.url||!Array.isArray(data.files)||
        (data.text!==null&&typeof data.text!=='string'))throw Error('Source changed')
      return data
    }
  })
  return <div className="min-w-0 space-y-2">
    <p className="text-xs font-semibold text-teal-800">{row.ref} · Filed {row.filed}</p>
    <h3 className={'break-words font-semibold '+(open?'':'line-clamp-3')}>{row.title}</h3>
    {row.status&&<p>Portal status · {row.status}{row.statusDate&&' · '+row.statusDate}</p>}
    <div className="flex flex-wrap gap-x-4 gap-y-1">
      <button type="button" aria-expanded={open} className={linkClass} onClick={()=>setOpen(!open)}>
        {open?'Close record':annualBudget(row)?'View budget and exhibits':'View record'}
      </button>
      <a className={linkClass} target="_blank" rel="noopener noreferrer" href={row.url}>City source <ArrowUpRight size={14}/></a>
    </div>
    {open&&<div className="space-y-2 rounded-lg bg-slate-50 p-3">
      {details.isLoading?<p role="status">Opening {row.ref}…</p>:details.isError?
        <p role="alert">Record unavailable. <button className={linkClass} onClick={()=>details.refetch()}>Retry</button></p>:
        <>
          <p className="text-xs text-slate-600">The copy may be a cover sheet. Verify the final text and effective date with the city.</p>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {details.data.files.filter(file=>/^https:\/\/atlantacityga\.iqm2\.com\/Citizens\/FileOpen\.aspx\?Type=(?:4|30)&ID=\d+$/i.test(file.url))
              .map((file,i)=><a key={i} className={linkClass+' break-all'} target="_blank" rel="noopener noreferrer" href={file.url}>
                {file.name} <ArrowUpRight size={14}/>
              </a>)}
          </div>
          {details.data.text?<pre tabIndex={0} aria-label={'Atlanta ordinance '+row.ref}
            className="max-h-96 overflow-y-auto whitespace-pre-wrap break-words font-sans text-sm leading-relaxed">{details.data.text}</pre>:
            <p>Open the linked city attachments for the full document.</p>}
        </>}
    </div>}
    <p className="text-xs text-slate-600">{row.available?'Index checked ':'Saved index · '}{row.checked.slice(0,10)} · Georgia Commons</p>
  </div>
}
