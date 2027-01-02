import {useMemo,useState} from 'react'
import {ArrowUpRight} from 'lucide-react'
import {billLabel} from '@/lib/legivoEvidence'
import {offices,pressRows,releaseMatches,trackedMention} from '@/lib/publicFeeds'
import {fieldClass,linkClass} from '@/lib/legivo'

const labels={house:'House',senate:'Senate'}
const checkTime=new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit',timeZone:'America/New_York'})

export default function GeorgiaPress({feed,session,numbers,trackingReady}){
  const [office,setOffice]=useState('')
  const [query,setQuery]=useState('')
  const [mine,setMine]=useState(false)
  const [limit,setLimit]=useState(8)
  const rows=useMemo(()=>pressRows(feed.sources),[feed.sources])
  const filtered=rows.filter(row=>(!office||office===row.office)&&releaseMatches(row,query)&&
    (!mine||trackedMention(row,numbers,session)))
  return <section className="rounded-xl border border-slate-200 bg-white p-5 text-sm">
    <h2 className="text-lg font-semibold text-slate-900">House &amp; Senate releases</h2>
    <p className="mt-1 text-slate-600">Statewide announcements from the press offices. Check bill activity for official actions.</p>
    <div className="my-4 flex flex-wrap items-center gap-3">
      <input type="search" className={fieldClass+' min-w-0 flex-1 basis-48'} aria-label="Search press releases"
        placeholder="Headline or bill number" value={query} onChange={e=>{setQuery(e.target.value);setLimit(8)}}/>
      <select className={fieldClass+' sm:!w-auto'} aria-label="Press office" value={office}
        onChange={e=>{setOffice(e.target.value);setLimit(8)}}>
        <option value="">Both chambers</option><option value="house">House</option><option value="senate">Senate</option>
      </select>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={mine} disabled={!trackingReady&&!mine} onChange={e=>{setMine(e.target.checked);setLimit(8)}}/>
        My bill numbers
      </label>
    </div>
    {mine&&<p className="mb-2 text-slate-600">Personal and team numbers mentioned during the session years. Confirm the session in the release.</p>}
    <div className="flex flex-wrap gap-x-6 gap-y-1 pb-2 text-xs text-slate-600" role="status">
      {Object.entries(feed.sources).map(([key,item])=><span key={key}>
        <a href={offices[key]} target="_blank" rel="noopener noreferrer" className={linkClass}>{labels[key]} ↗</a>
        {' · '}{item.available?'Checked ':feed.isLoading?'Checking… Saved ':'Saved '}{checkTime.format(new Date(item.checked))} ET
      </span>)}
      {feed.isError&&<button onClick={()=>feed.refetch()} className="underline">Retry</button>}
    </div>
    {!filtered.length&&<p className="py-4" role="status">No matching releases in the latest 50 from each office.</p>}
    <ol className="divide-y divide-slate-100">
      {filtered.slice(0,limit).map(row=><li key={row.office+row.id} className="space-y-1 py-3">
        <p className="text-xs font-medium text-slate-600">{labels[row.office]} · {row.day}
          {row.bills.map(bill=><span className="ml-2 inline-block rounded bg-teal-50 px-1.5 py-0.5 text-teal-900" key={bill}>{billLabel(bill)}</span>)}</p>
        <a href={row.url} target="_blank" rel="noopener noreferrer" className="block break-words font-semibold text-slate-900 hover:text-teal-800 hover:underline">
          {row.title} <ArrowUpRight className="inline text-teal-800" size={15}/>
        </a>
      </li>)}
    </ol>
    {filtered.length>limit&&<button className={linkClass} onClick={()=>setLimit(limit+8)}>Show more releases ({filtered.length-limit} left)</button>}
  </section>
}
