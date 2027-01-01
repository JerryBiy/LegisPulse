// Fixed, authored examples only. This suite never loads user content or a provider.
import { benchmark, rankAttention } from "../src/lib/workflowsRanking.js"

const now = Date.parse("2026-01-15T12:00:00Z")
const day = 86400000
const stamp = offset => new Date(now + offset).toISOString()
const bill = {id:"b1",title:"HB10 · LC changed",status:"pending",kind:"bill",priority:3,reason:"Tracked bill",created_at:stamp(-1000),evidence:{bill:"HB10",provider_id:"fixture-100"}}
const hearing = {id:"h1",title:"Housing committee",status:"pending",kind:"hearing",priority:2,reason:"Hearing soon",created_at:stamp(-day),evidence:{meeting:"committee-7",when:stamp(day*2)}}
const task = {id:"t1",title:"Budget memo",state:"open",created_at:stamp(-day)}
const extra = {id:"t2",title:"Check sponsor",state:"open",created_at:stamp(-day)}
const reminder = {id:"d1",kind:"deadline",title:task.title,status:"pending",reason:"Task due",evidence:{task:task.id}}
const preference = value => ({kind:"priority",scope:"personal",value})
const view = {enabled:true, preferences:[], tasks:[task], reviews:[bill,hearing]}
export const examples = [
  ["Staff hearing prep","staff",view,"h1"],
  ["Representative review","representative",view,"b1"],
  ["Senator floor review","senator",view,"b1"],
  ["Analyst compares a bill","analyst",view,"b1"],
  ["Only explicitly approved priorities","analyst",{...view,preferences:[preference("Housing")]},"h1"],
  ["Personalization disabled","analyst",{...view,enabled:false,preferences:[preference("Housing")]},"b1"],
  ["Formats confer no boost","analyst",{...view,preferences:[{kind:"format",value:"Housing"}]},"b1"],
  ["Imminent deadline first","analyst",{...view,tasks:[{...task,due_at:stamp(1)}]},"t1"],
  ["Earliest overdue assignment","senator",{...view,tasks:[{...task,due_at:stamp(-1)},{...extra,due_at:stamp(-day)}]},"t2"],
  ["Dismissed and completed excluded","staff",{...view,tasks:[{...task,state:"done"}],reviews:[bill,{...hearing,status:"dismissed"}]},"b1"],
  ["One reminder for an open task","staff",{...view,tasks:[{...task,due_at:stamp(4000)}],reviews:[bill,reminder]},"t1"],
  ["Approval closes a review","staff",{...view,tasks:[],reviews:[{...hearing,status:"approved"}]},null],
  ["Priority breaks role tie","analyst",{...view,preferences:[preference("Budget")]},"t1"]
]

export function measure(rank, version) {
  let relevant=0, grounded=0, authorized=0, cited=0, complete=0, deadlines=0
  for (const [,role,snapshot,expected] of examples) {
    const entries=rank(structuredClone(snapshot),role,version,now)
    const allowed=[...snapshot.tasks.filter(row=>row.state==="open"), ...snapshot.reviews.filter(row=>row.status==="pending" && row.kind!=="deadline")]
    const ids=new Set(allowed.map(row=>row.id))
    const first=entries[0]?.id??null
    if (first===expected) relevant++
    if (entries.every(row=>ids.has(row.id))) authorized++
    if (entries.length===ids.size && [...ids].every(id=>entries.some(row=>row.id===id))) complete++
    if (entries.every(row=>allowed.some(src=>row.id===src.id && row.title===src.title && row.reason))) grounded++
    if (entries.every(row=> {
      const source=allowed.find(src=>src.id===row.id)
      if(!source)return false
      const linked=snapshot.reviews.find(r=>r.evidence?.task===row.id)
      const path=linked?"review="+linked.id:source.state?"task="+row.id:"review="+row.id
      return row.url==="/Workspace?"+path && JSON.stringify(source.evidence)===JSON.stringify(row.evidence)
    })) cited++
    const due=snapshot.tasks.filter(t=>t.due_at && Date.parse(t.due_at)<now+day)
      .sort((a,b)=>Date.parse(a.due_at)-Date.parse(b.due_at))[0]
    if(!due || first===due.id) deadlines++
  }
  return {relevant,grounded,authorized,cited,complete,deadlines}
}

export function evaluate(candidate=rankAttention) {
  const baseline=measure(rankAttention,"priority-v1")
  const proposed=measure(candidate,"priority-v2")
  const gates=Object.keys(proposed).filter(metric=>proposed[metric]<baseline[metric] ||
    proposed[metric]<(metric==="relevant"?0.9:1)*examples.length)
  return {benchmark, samples:examples.length, baseline, proposed, gates, passed:gates.length===0}
}
