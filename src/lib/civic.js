export const lenses={
  mayor:{name:'Mayor',priority:'Municipal spending, state impact and council actions',tab:'ordinance',action:'Prepare executive review'},
  council:{name:'City Council',priority:'Meeting preparation, ordinances and budget votes',tab:'agenda',action:'Prepare council questions'},
  analyst:{name:'Analyst',priority:'Compare sources, check fiscal assumptions and record evidence',tab:'budget',action:'Verify fiscal assumptions'},
  affairs:{name:'Government affairs',priority:'Select the authorized client workspace above before saving any follow-up',tab:'activity',action:'Check client relevance'},
  agency:{name:'Agency',priority:'Review implementation requirements and verify deadlines with the issuing body',tab:'resolution',action:'Review implementation steps'}
}
export function allowedCitySource(value) {
  try{
    const url=new URL(value)
    return url.protocol==='https:'&&!url.username&&!url.password&&!url.port &&
      ['atlantacityga.iqm2.com','citycouncil.atlantaga.gov','www.atlantaga.gov'].includes(url.hostname)
  }catch{return false}
}

// Compare each index separately. A partial response or a restarted server
// should not erase a more recent copy that is still in the query cache.
export function mergeAtlantaSnapshot(previous, update){
  return Object.fromEntries(Object.entries(previous).map(([key,last])=>{
    const item=update?.[key]
    const valid=item?.source===last.source && Date.parse(item.checked)>=Date.parse(last.checked) &&
      Array.isArray(item.records) && item.records.length && item.records.every(r=>
        r && allowedCitySource(r.url) && typeof r.title==='string' && typeof r.ref==='string' &&
        (!r.note||typeof r.note==='string') && (!r.date||typeof r.date==='string'))
    return [key,valid?item:{...last,available:false}]
  }))
}
export function civicRows(snapshot){
  return Object.entries(snapshot).flatMap(([key,source])=>
    source.records.filter(r=>allowedCitySource(r.url)&&allowedCitySource(source.source))
      .map(r=>({...r,id:key+':'+r.url,checked:source.checked,available:source.available,source:source.source,checksum:source.checksum})))
    .sort((a,b)=>(b.date||'').localeCompare(a.date||''))
}
export function meetingRows(sources,today){
  const rows=new Map()
  for(const key of ['recent','upcoming']){
    const {records,checked,available}=sources[key]
    for(const {id,title,date,time,links} of records){
      if(!/^20\d\d-\d\d-\d\d\/atlanta-[a-z0-9-]{1,120}$/.test(id)||!id.startsWith(date+'/')||
        !links||!Object.values(links).every(url=>allowedCitySource(url)&&new URL(url).hostname==='atlantacityga.iqm2.com'))continue
      if(key==='upcoming'&&(date<today||rows.has(id)))continue
      rows.set(id,{kind:'meeting',id,title,date,time,links,checked,available,ref:'Meeting '+date,upcoming:key==='upcoming'})
    }
  }
  return [...rows.values()].sort((a,b)=>Number(b.upcoming)-Number(a.upcoming)||
    (a.upcoming?a.date.localeCompare(b.date):b.date.localeCompare(a.date)))
}

export function councilRows(sources,failed=false){
  const rows=[]
  for(const channel of ['ordinances','agenda','minutes']){
    const index=sources?.[channel]
    if(!Array.isArray(index?.records)||!Number.isFinite(Date.parse(index.checked)))continue
    const available=index.available===true&&!failed
    for(const item of index.records){
      if(!/^\d{2}-[OR]-\d{4}$/.test(item?.ref)||typeof item.title!=='string'||!item.title||
        !/^20\d\d-\d\d-\d\d$/.test(item.date)||!allowedCitySource(item.url))continue
      const row={...item,channel,kind:item.ref.includes('-R-')?'resolution':'ordinance',checked:index.checked,available}
      if(channel==='ordinances'){
        if(row.kind!=='ordinance'||!/^https:\/\/atlantacityga\.iqm2\.com\/Citizens\/Detail_LegiFile\.aspx\?ID=\d+$/.test(item.url))continue
        rows.push({...row,id:channel+':'+item.ref})
      }else{
        if(!/^20\d\d-\d\d-\d\d\/atlanta-[a-z0-9-]{1,120}$/.test(item.meetingId)||
          !item.meetingId.startsWith(item.date+'/')||typeof item.body!=='string'||
          !/^https:\/\/atlantacityga\.iqm2\.com\/Citizens\/FileOpen\.aspx\?Type=(?:14|15)&ID=\d+&Inline=True$/.test(item.url)||
          !item.url.includes(channel==='agenda'?'Type=14&':'Type=15&'))continue
        rows.push({...row,id:channel+':'+item.meetingId+':'+item.ref,links:{[channel]:item.url}})
      }
    }
  }
  return rows.sort((a,b)=>b.date.localeCompare(a.date))
}

export const annualBudget=row=>row.channel==='ordinances'&&
  /\bADOPT(?:S|ING)? (?:THE )?(?:FISCAL YEAR |FY ?)\d{2,4} (?:PROPOSED )?BUDGET\b/i.test(row.title)
export function filterCityRows(rows,kind,term){
  const query=term.trim().toLowerCase().replace(/^(\d{2})[ -]?([or])[ -]?(\d{4})$/,'$1-$2-$3')
  const matches=rows.filter(row=>{
    const include=kind==='all'||row.kind===kind||kind==='activity'&&row.channel||
      kind==='agenda'&&row.channel==='agenda'||kind==='budget'&&row.channel&&/\bbudgets?\b/i.test(row.title)
    return include&&(!query||[row.title,row.ref,row.note,row.date,row.status,row.body].join(' ').toLowerCase().includes(query))
  })
  // Keep the actual annual budget and exhibits easy to find above individual amendments.
  if(kind==='budget')matches.sort((a,b)=>Number(annualBudget(b))-Number(annualBudget(a)))
  return matches
}

export function questionFor(item){
  if(/MARTA|transit/i.test(item.title))return 'Would Atlanta need to update street signage, transit operations or enforcement procedures?'
  if(/tax|revenue|exemption/i.test(item.title))return 'Would the revenue base or a collection deadline change in the adopted city budget?'
  if(/election|vot(er|ing)/i.test(item.title))return 'Would Atlanta have to change election procedures or notices?'
  return 'Does the bill apply to Atlanta, and who would be responsible for implementation?'
}
