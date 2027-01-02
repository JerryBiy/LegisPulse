import diff from "fast-diff";
import {tasks,noFinding,turnLink,turnTime} from "./legivoTasks.js";

// Shared, deterministic evidence contract. Safe to import in Node and the browser.
export const PROMPT_VERSION = "ga-evidence-5";
export const intents = Object.freeze({
  research: tasks.research.name, brief: tasks.brief.name, draft: "Policy memo",
  meeting: tasks.meeting.name, fiscal: "Fiscal impact", compare: "Version review",
  verify: "Verify a claim", monitor: "Status watch", workflow: "Follow-up tasks"
});
export const scopes = {official:"Public sources", workspace:"My authorized work", combined:"Public and workspace"};
export const sourceLabels = {
  bill:"Georgia bill archive", version:"Source document", meeting:"Georgia meeting archive",
  agenda:"Working agenda", note:"Office note", segment:"Transcript excerpt", doc:"Workspace document"
};
const guides = {
  research: tasks.research.hint,
  brief: tasks.brief.hint,
  draft: "Outline a policy memo with a question, source-backed findings, options and uncertainties.",
  meeting: tasks.meeting.hint,
  fiscal: "Use fiscal source documents only for cost figures. Clearly state any missing estimates.",
  compare: "Compare the selected versions and distinguish a changed clause from a changed label. Never infer chronology.",
  verify: "Check the claim against verbatim source passages. Do not speculate about omitted text.",
  monitor: "Summarize available status and dates. Do not infer a final outcome from an intermediate action.",
  workflow: "Suggest review steps for this material without taking action."
};
export const specialist = intent => guides[intent] ?? guides.research;

export function normalizeBill(value) {
  const text=String(value||"").toUpperCase().trim()
    .replace(/^(HOUSE|SENATE)\s+(BILL|RESOLUTION)\b/,(_,chamber,kind)=>chamber[0]+kind[0])
    .replace(/\s+/g,"").replace(/^([HS][BR])-(?=\d)/,"$1").replace(/(\d)-EX$/,"$1EX");
  return /^(HB|HR|SB|SR)\d+[A-Z]*$/.test(text)?text:null;
}
export function billForSession(number,session) {
  return number && (session?.special ?? session?.is_special) ? number.replace(/(\d)EX$/,"$1") : number;
}
export function billsInQuestion(value){
  return (String(value||"").match(/\b(?:[HS][BR]|(?:House|Senate)\s+(?:Bill|Resolution))\s*-?\s*\d+(?:[\s-]*EX|[a-z]*)\b/gi)||[])
    .map(normalizeBill).filter(Boolean);
}
export function billInQuestion(value) {
  return billsInQuestion(value)[0]||null;
}
export function questionTerms(value) {
  return value.replace(/\b(?:how|what|why|when|where|which|would|could|should|does|do|is|the|there|any|please|give|show|me|changes?|summary|summarize|legislation|bills?|research|about|Georgia|affect|impact|status|latest|in|of|for|to|on|our)\b/gi," ")
    .replace(/[?!,]/g," ").trim().replace(/\s+/g," ").slice(0,180);
}
export function queryArgs({query="",scope="official",bill="",meeting="",version=""}={}) {
  return { p_query:query.trim().slice(0,180), p_scope:scope, p_bill:normalizeBill(bill),
    p_meeting:meeting.trim()||null, p_version:version.trim()||null };
}
export function safeSource(value) {
  try {
    const url=new URL(value);
    return url.protocol==="https:" && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}
// Stable archive references predate the Georgia source adapter. A local row ID
// cannot be used to construct a Georgia General Assembly URL.
export function normalizeEvidence(row) {
  if(row.kind!=="bill"||row.visibility!=="archive")return row;
  const url=safeSource(row.url);
  const official=url?.match(/^https:\/\/(?:www\.)?legis\.ga\.gov\/legislation\/([1-9]\d*)\/?$/);
  const local=String(row.ref||"").match(/^bill:(\d+)$/);
  return {...row,url:official?url:null,anchor:official?"Georgia General Assembly · "+official[1]:
    "Archive record"+(local?" · "+local[1]:"")};
}
export function isStale(value,now=Date.now()) {
  const time=Date.parse(value);
  return !Number.isFinite(time)|| now-time>7*86400000;
}
export function scopeMatches(selection,expected) {
  return selection?.state==="GA" && selection.state===expected?.state &&
    Number(selection.session_id)===Number(expected.session_id) &&
    (selection.team_id||null)===(expected.team_id||null) && selection.profile===expected.profile;
}

export function rankSources(sources,preferences=[]) {
  const terms=preferences.filter(p=>p.kind==="priority").flatMap(p=>
    String(p.value||"").toLowerCase().split(/[\s,;]+/).filter(t=>t.length>3)).slice(0,20);
  const score = row => terms.filter(t=>(row.title+" "+row.excerpt).toLowerCase().includes(t)).length;
  return terms.length?[...sources].sort((a,b)=>score(b)-score(a)):sources;
}

export const billLabel=bill=>String(bill||"").replace(/^([HS][BR])(\d)/,"$1 $2");
export const reviewGroups=tasks.research.groups;
export function reviewDraft({sources,entries,review,recording}){
  const source=sources[0];
  const kind=review.kind||"research";
  const task=tasks[kind];
  const meeting=kind==="meeting";
  const lines=[task.name+" · "+(meeting?source.title:billLabel(source.bill)+" · "+source.version)];
  const groups=review.focused?[["Answer","Your question"],...task.groups]:task.groups;
  if(meeting)lines.push("Machine transcript excerpts. Check names, votes and dates against the recording.");
  if(recording?.bills?.length)lines.push("Bills mentioned\n"+recording.bills.map(({bill,seconds})=>
    bill+" ["+turnTime(seconds)+"] "+turnLink(recording.video,seconds)).join("\n"));
  for(const [label,heading] of groups){
    const items=entries.filter(e=>e.label===label);
    if(!items.length&&!meeting&&label!=="Answer")continue;
    if(label==="For")lines.push("Possible arguments · These interpretations describe potential effects.");
    if(label==="Issue")lines.push("Suggested topics and questions for the hearing.");
    const rows=items.map(e=>{
      const at=meeting?turnTime(e.seconds):e.page?"p. "+e.page:"";
      const url=meeting&&turnLink(recording?.video,e.seconds);
      return "• "+e.analysis+(at?" ["+at+"]":"")+(url?" "+url:"");
    });
    lines.push(heading+"\n"+(rows.join("\n")||noFinding(label)));
  }
  if(kind==="research"){
    const refs=review.codes.map(({code,page})=>"§ "+code+(page?" (p. "+page+")":""));
    lines.push("Georgia Code sections cited in the document\n"+(refs.join(", ")||"No numbered sections found."));
  }
  lines.push("Source\n"+[review.publisher,review.document,source.issued,source.anchor,safeSource(source.url)].filter(Boolean).join(" · "));
  const extracted=entries.every(e=>e.extract);
  const method=meeting?"transcript excerpts":"a rule-based reading of the bill";
  const message=review.issue&&extracted?(review.issue==="limited"?"AI request limit reached.":"AI analysis was unavailable.")+" Showing "+method+".":
    entries.some(e=>e.extract)&&!extracted?"Some findings come directly from "+method+".":"";
  const coverage=!meeting&&!extracted&&review.requestedAI
    ?review.excerptPages&&review.pageCount>1
      ?"AI used excerpts from "+review.excerptPages+" of "+review.pageCount+" pages."
      :"AI used selected excerpts."
    :"";
  const incomplete=review.partialAnswer&&entries.some(e=>e.label==="Answer")
    ?"Some parts need checking. Read the cited provisions for conditions and exceptions.":"";
  const note=[review.archived&&"Using an archived copy because the live document was unavailable.",coverage,incomplete,message].filter(Boolean).join(" ");
  if(note)lines.push(note);
  return {text:lines.join("\n\n"),gaps:[],review,entries,note,recording};
}

function passageReview(versions,sources,gaps) {
  const rows=versions.filter(v=>v.anchor?.startsWith("text"));
  if(rows.length<2||rows.some(v=>!v.issued||!v.bill||v.anchor.includes("OCR review"))||
    new Set(rows.map(v=>v.issued)).size!==rows.length||new Set(rows.map(v=>v.bill)).size!==1||
    new Set(rows.map(v=>v.version)).size!==rows.length) {
    gaps.push("A predecessor is unconfirmed. Select two distinct dated versions and verify the sequence.");
    return "";
  }
  const [recent,earlier]=[...rows].sort((a,b)=>b.issued.localeCompare(a.issued));
  const passage=s=>s.excerpt.replace(/\s+/g," ").trim().slice(0,1400);
  const parts=diff(passage(earlier),passage(recent));
  const count=op=>parts.filter(p=>p[0]===op).reduce((n,p)=>n+p[1].length,0);
  const added=count(1),removed=count(-1);
  const heading="Compared excerpts · "+earlier.version+" ["+(sources.indexOf(earlier)+1)+"] to "+recent.version+" ["+(sources.indexOf(recent)+1)+"]";
  gaps.push("Comparison covers the two most recent dated matching excerpts only. Headers and line numbers can change. Check the full documents for legal effect.");
  if(!added&&!removed)return heading+"\nThe retrieved passages match.";
  return heading+"\n"+removed+" characters removed · "+added+" characters added.\n"+
    parts.filter(p=>p[0]&&p[1].trim().length>=4).slice(0,8).map(([op,body])=>
      (op===1?"Added":"Removed")+" “"+body.trim().slice(0,150)+(body.trim().length>150?"…":"")+"”").join("\n");
}

const reviewQuestions={
  research:"Which provisions support and which complicate the stated objective?",
  brief:"What is on the published agenda? Which change should the witness explain?",
  draft:"What problem is documented? Which options should the office evaluate?",
  meeting:"Who should confirm the speaker, amendment wording and disposition?",
  fiscal:"What year, funding source and assumptions underlie any official estimate?",
  compare:"Are all intervening versions available? Does a changed passage affect the operative text?",
  monitor:"Is there a later action or calendar entry at the source?",
  verify:"Which words in the source establish the claim? Which parts remain unsupported?",
  workflow:"Confirm the recipient, deadline and authorization before assigning follow-up."
};

export function assembleDraft(intent,sources,entries=[],profile="staff") {
  const lines=[],gaps=[];
  const versions=sources.filter(s=>s.kind==="version");
  const fiscal=versions.filter(s=>s.anchor?.startsWith("fiscal"));
  const transcripts=sources.filter(s=>s.kind==="segment");
  if(!sources.length)return {text:"",gaps:["No authorized matching evidence in this Georgia session. Check the bill or meeting ID, select another session, or broaden the search."]};
  if(sources.some(s=>s.visibility==="archive" && isStale(s.indexed)))gaps.push("Archive is over seven days old or undated. Verify current status with the publisher.");
  if(sources.some(s=>!s.url && s.visibility==="archive"))gaps.push("Some records have no source link. Their archive identifiers are shown.");
  if(sources.some(s=>s.visibility!=="archive"))gaps.push("Personal records, team notes and transcripts are working material. Verify them independently.");
  if(intent==="fiscal"&&!fiscal.length)gaps.push("No official fiscal note found. No cost estimate is available.");
  if(intent==="compare"){
    const review=passageReview(versions,sources,gaps);
    if(review)lines.push(review);
  }
  if(intent==="research"||intent==="brief"||intent==="draft"){
    const sections=versions.flatMap(s=>[...new Set(s.excerpt.match(/\b\d{1,3}-\d{1,3}-\d{1,4}(?:\.\d+)?\b/g)||[])]
      .map(code=>code+" ["+(sources.indexOf(s)+1)+"]"));
    if(sections.length)lines.push("Possible Georgia Code references in the excerpts\n"+sections.slice(0,12).join(", "));
  }
  if(intent==="meeting"&&!transcripts.length)gaps.push("No accessible transcript excerpts. Attendance, votes and speaker identities are unverified.");
  if(intent==="brief"&&!sources.some(s=>s.kind==="agenda"||s.kind==="meeting"))
    gaps.push("No matching agenda or hearing record. Confirm the hearing before circulating this briefing.");
  if(intent==="verify"||intent==="research")gaps.push("Only matching records in the selected Georgia session were searched. Cross-state coverage is unavailable here.");
  if(!versions.length&&sources.some(s=>s.kind==="bill"))gaps.push("No matching full-text version is indexed. A bill listing cannot establish the exact statutory change.");
  if(entries.length) {
    for(const item of entries)lines.push(item.label+" ["+item.index+"]\n"+item.analysis+"\n“"+item.quote+"”");
  } else {
    const preferred=intent==="monitor"?["bill","meeting"]:intent==="brief"?["agenda","meeting","bill","version","note"]:
      intent==="meeting"?["segment","agenda","meeting","note"]:intent==="compare"?["version"]:[];
    const score=s=>preferred.includes(s.kind)?preferred.indexOf(s.kind):preferred.length;
    const candidates=intent==="fiscal"?fiscal:[...sources].sort((a,b)=>score(a)-score(b));
    for(const s of candidates.slice(0,7)){
      const index=sources.indexOf(s)+1;
      const summary=s.excerpt?.trim()||"No text excerpt available.";
      const marker=s.kind==="segment"?(summary.includes("?")?"Possible question":/\bamend/i.test(summary)?"Possible amendment":
        /\b(?:follow up|send|schedule|assigned|prepare)\b/i.test(summary)?"Possible follow-up":"Transcript"):"";
      lines.push((marker?marker+" · ":"")+s.title+" ["+index+"]\n"+[s.issued,s.version,s.anchor].filter(Boolean).join(" · ")+"\n"+summary.slice(0,680)+(summary.length>680?"…":""));
    }
    if(!lines.length)lines.push("No supporting passages were found for this task.");
  }
  const question=profile==="representative"||profile==="senator"?"Which provisions require a vote or constituent follow-up?":
    profile==="analyst"?"Which findings still need independent evidence?":"Which items need an owner, deadline or follow-up?";
  lines.push("For review\n"+reviewQuestions[intent]+"\n"+question);
  if(gaps.length)lines.push("Evidence limits\n"+gaps.join("\n"));
  // Refer to sources by stable identities in addition to local ordinal labels.
  lines.push("Source register\n"+sources.map((s,i)=>"["+(i+1)+"] "+[s.ref,s.state,s.session,s.version,s.issued,s.anchor,safeSource(s.url)].filter(Boolean).join(" · ")).join("\n"));
  return {text:lines.join("\n\n"),gaps};
}
