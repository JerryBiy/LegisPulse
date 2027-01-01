export const lenses={
  mayor:{name:'Mayor',priority:'Municipal spending, state impact and council actions',tab:'ordinance',action:'Prepare executive review'},
  council:{name:'City Council',priority:'Meeting preparation, ordinances and budget votes',tab:'agenda',action:'Prepare council questions'},
  analyst:{name:'Analyst',priority:'Compare sources, check fiscal assumptions and record evidence',tab:'budget',action:'Verify fiscal assumptions'},
  affairs:{name:'Government affairs',priority:'Select the authorized client workspace above before saving any follow-up',tab:'notice',action:'Check client relevance'},
  agency:{name:'Agency',priority:'Review implementation requirements and verify deadlines with the issuing body',tab:'resolution',action:'Review implementation steps'}
}
export function allowedCitySource(value) {
  try{
    const url=new URL(value)
    return url.protocol==='https:'&&!url.username&&!url.password&&!url.port &&
      ['atlantacityga.iqm2.com','citycouncil.atlantaga.gov','www.atlantaga.gov'].includes(url.hostname)
  }catch{return false}
}
export function civicRows(snapshot){
  return Object.entries(snapshot).flatMap(([key,source])=>
    source.records.filter(r=>allowedCitySource(r.url)&&allowedCitySource(source.source))
      .map(r=>({...r,id:key+':'+r.url,checked:source.checked,available:source.available,source:source.source,checksum:source.checksum})))
    .sort((a,b)=>(b.date||'').localeCompare(a.date||''))
}
export function questionFor(item){
  if(/MARTA|transit/i.test(item.title))return 'Would Atlanta need to update street signage, transit operations or enforcement procedures?'
  if(/tax|revenue|exemption/i.test(item.title))return 'Would the revenue base or a collection deadline change in the adopted city budget?'
  if(/election|vot(er|ing)/i.test(item.title))return 'Would Atlanta have to change election procedures or notices?'
  return 'Does the bill apply to Atlanta, and who would be responsible for implementation?'
}
