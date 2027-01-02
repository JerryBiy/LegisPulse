import { useEffect, useState } from "react"

// Shared by tracked version alerts and the interactive comparison page.
export function useTextChanges(previous, current, ordered=true) {
  const [delta,setDelta]=useState(null)
  useEffect(()=>{
    setDelta(null)
    if(!previous || !current || !ordered)return
    if(previous.length+current.length>400000){setDelta(false);return}
    const worker=new Worker(new URL('../../services/compare.worker.js',import.meta.url),{type:'module'})
    const stop=()=>{worker.terminate();setDelta(false)}
    const timer=window.setTimeout(stop,4500)
    worker.onerror=()=>{clearTimeout(timer);stop()}
    worker.onmessage=e=>{clearTimeout(timer);setDelta(e.data.length<12000?e.data:false);worker.terminate()}
    worker.postMessage({previous,current})
    return ()=>{clearTimeout(timer);worker.terminate()}
  },[previous,current,ordered])
  return delta
}

export function ChangeHint({delta,ordered=true}) {
  return <p>{!ordered?'Date or sequence is ambiguous. Verify both records before inferring a change.':delta===false?
      'Highlighting unavailable for this document size or complexity. Review the originals.':delta?.every(([op])=>op===0)?"The extracted texts are identical.":delta?
      'Removed text is struck through. Insertions are underlined. Check formatting against the originals.':'Comparing extracted text…'}</p>
}

export function DocumentText({content,delta,side:i}) {
  return <div tabIndex={0} className="max-h-80 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere] leading-relaxed">
        {delta?delta.map(([op,body],key)=>op===0?body:op===1?(i?<ins key={key} className="bg-emerald-100">{body}</ins>:null):
          (i?null:<del key={key} className="bg-red-100">{body}</del>)):content}
      </div>
}
