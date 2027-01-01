// PostgREST can choose different index plans for different offsets. Use a unique
// order, check the exact count and reject overlaps instead of hiding lost rows.
export async function readBillPages(page, state, sessionId, pageSize=1000) {
  for (let attempt=0; attempt<2; attempt++) {
    const first=await page(0,pageSize-1,true)
    if(first.error) throw first.error
    const rows=[...(first.data||[])]
    const total=first.count
    if(total!=null && rows.length>0){
      const size=rows.length
      for(let offset=size;offset<total;offset+=size*3){
        const results=await Promise.all([0,1,2].map(i=>offset+size*i).filter(from=>from<total)
          .map(from=>page(from,Math.min(total, from+size)-1,false)))
        for(const result of results){
          if(result.error) throw result.error
          rows.push(...(result.data||[]))
        }
      }
    }else if(total==null && rows.length===pageSize){
      for(;;){
        const more=await page(rows.length,rows.length+pageSize-1,false)
        if(more.error) throw more.error
        if(!more.data?.length) break
        if(rows[rows.length-1].id===more.data[more.data.length-1].id) throw Error('The bill service repeated a page. Please retry.')
        rows.push(...more.data)
        if(more.data.length<pageSize) break
      }
    }
    if(rows.some(b=>b.state!==state || Number(b.session_id)!==sessionId || !b.id)) throw Error('Bill session mismatch.')
    if((total==null || rows.length===total) && new Set(rows.map(b=>b.id)).size===rows.length) return rows
  }
  throw Error('The session changed during loading. Refresh to retrieve a complete list.')
}

export function checkMasterSession(data,id) {
  const meta=data?.masterlist?.session
  const session=meta?.session || meta
  if(!session || Number(session.session_id)!==Number(id) || (session.state && session.state!=='GA')) {
    throw Error('LegiScan returned an unverified session. No records were changed.')
  }
  for(const [key,entry] of Object.entries(data.masterlist)){
    if(key==='session') continue
    const item=entry?.bill ?? entry
    if(!item?.bill_id || !(item.number || item.bill_number) || (item.session_id && Number(item.session_id)!==Number(id))) {
      throw Error('LegiScan returned an incomplete or mixed session.')
    }
  }
  return data
}
