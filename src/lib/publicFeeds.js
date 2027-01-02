import {normalizeBill,billForSession} from './legivoEvidence.js'

export const offices={house:'https://house-press.com',senate:'https://senatepress.net'}
export const georgiaDate=date=>new Intl.DateTimeFormat('en-CA',{
  year:'numeric',month:'2-digit',day:'2-digit',timeZone:'America/New_York'
}).format(new Date(date))

export function pressRows(data){
  return Object.keys(offices).flatMap(office=>data[office].records.filter(row=>{
    try{
      const url=new URL(row.url)
      return url.origin===offices[office]&&!url.username&&!url.password&&Number.isFinite(Date.parse(row.date))&&
        typeof row.title==='string'&&Array.isArray(row.bills)
    }catch{return false}
  }).map(row=>({...row,office,day:georgiaDate(row.date)}))).sort((a,b)=>b.date.localeCompare(a.date))
}

// A number mention can help find a release. It cannot establish the session,
// a vote or another change in status. Keep EX and regular numbers separate.
export function trackedMention(row,numbers,session){
  const year=Number(row.day.slice(0,4))
  if(!session||!(year>=session.year_start&&year<=session.year_end))return false
  const special=[true,1,'1'].includes(session.special??session.is_special)
  return row.bills.some(bill=>/EX$/.test(bill)===special &&
    numbers.includes(billForSession(bill,{special})))
}
export function releaseMatches(row,query){
  const number=normalizeBill(query)
  return number?row.bills.includes(number):row.title.toLowerCase().includes(query.trim().toLowerCase())
}

export function mergeFeed(saved,update){
  return Object.fromEntries(Object.entries(saved).map(([key,last])=>{
    const next=update?.[key]
    const valid=Date.parse(next?.checked)>=Date.parse(last.checked)&&Array.isArray(next.records)&&
      (key==='upcoming'||next.records.length>0)
    return [key,valid?next:{...last,available:false}]
  }))
}
