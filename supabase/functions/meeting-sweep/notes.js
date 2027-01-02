// One set of labels drives the model schema, verification, view and saved copy.
export const tasks=Object.freeze({
  research:{name:"Bill summary",action:"Summarize bill",hint:"What changes, arguments on both sides and cited Code sections.",
    groups:[["Proposal","What the bill does"],["For","Case for"],["Against","Case against"]]},
  brief:{name:"Committee brief",action:"Prepare brief",hint:"Key provisions, issues to examine and questions for witnesses.",
    groups:[["Provision","Key provisions"],["Issue","Issues to examine"],["Question","Questions for witnesses"]]},
  meeting:{name:"Meeting notes",action:"Use AI",hint:"Discussion, decisions and follow-ups from one transcript.",
    groups:[["Discussion","Discussion"],["Decision","Decisions"],["Follow-up","Follow-ups"]]}
});

export function taskLabels(intent,focused){
  const groups=tasks[intent].groups.map(([id])=>id);
  return focused?["Answer",...groups]:groups;
}

export function asksQuestion(question,intent){
  if(intent==="meeting"&&question?.trim())return true;
  const text=String(question||"").replace(/\b(?:[HS][BR]|(?:House|Senate)\s+(?:Bill|Resolution))\s*-?\s*\d+[a-z]*\b/gi," ").trim();
  if(/[?]|\b(?:who|what|when|why|where|which|how|does|would|could|can|did|explain|focus|cost|impact|about|affect)\b/i.test(text))return true;
  return /[a-z0-9]/i.test(text.replace(/\b(?:please|give|me|a|an|the|for|and|on|this|prepare|write|research|summarize|summary|bill|committee|brief|briefing|meeting|notes|of|georgia|ga)\b/gi,""));
}

export const turnTime=seconds=>{
  if(!Number.isFinite(seconds))return "";
  const n=Math.floor(seconds);
  return [Math.floor(n/3600),Math.floor(n/60)%60,n%60].map((s,i)=>i?String(s).padStart(2,"0"):String(s)).join(":");
};
export const turnLink=(url,seconds)=>url&&Number.isFinite(seconds)&&/^https:\/\/vimeo\.com\/\d+$/.test(url)?
  url+"#t="+Math.floor(seconds)+"s":null;

// Verbatim excerpts when AI is off. A motion or a question on its own cannot
// establish an outcome. Do not guess speakers, vote counts or owners.
const decision=/\b(?:(?:motion|bill|amendment|substitute|resolution|minutes|measure|report|item|recommendation|HB|SB|HR|SR)\s+(?:\d+\s+)?(?:(?:is|are|has been)\s+)?(?:passes|carries|fails|adopted|approved|tabled|rejected|withdrawn)|(?:we|the committee) (?:have |has )?(?:voted to|decided to))\b/i;
const follow=/\b(?:follow[ -]?up|next (?:\w+ ){0,2}(?:meeting|hearing)|(?:will|please|need to|going to|agreed to|asked to) (?:send|submit|review|return|provide|schedule|meet|bring|report|follow|circulate|request|check|contact|distribute)|(?:will|shall) reconvene)\b/i;
const uncertain=/\b(?:if|would|might|hoping|last (?:year|week|month|session|meeting)|yesterday|previously|ago|earlier|could|whether|unless|not|never|didn't)\b/i;
export function meetingKind(text){
  if(!text.includes("?")&&!uncertain.test(text)&&decision.test(text))return "Decision";
  if(!text.includes("?")&&!uncertain.test(text)&&follow.test(text))return "Follow-up";
  return "Discussion";
}
// A presentation, the call for questions and a vote can all mention a bill
// without explaining it. Prefer excerpts on how the proposal would work.
// These hints rank existing quotations only. They cannot establish an outcome.
const effect=/\b(?:(?:would|will|could|shall|must|may|still|no longer) (?:be (?:able|required) to|have to|allow|require|prohibit|change|extend|remove|pay|fund|apply|increase|decrease|reduce|create|provide|include|cover|qualify)|allow(?:s|ing)|require(?:s|d|ment|ments)|prohibit(?:s|ed)|eligible|effective date|take[s]? effect|instead of|under (?:current|existing) law|purpose of (?:the|this) (?:bill|proposal))\b/i;
const procedure=/\b(?:present (?:the|this|your) (?:bill|resolution)|copy of (?:the|this) (?:bill|resolution)|will of the committee|(?:any|no) (?:more |further )?questions|call (?:this|the) meeting to order|have a quorum|recognize the (?:chair|author|gentleman))\b/i;
const illustration=/\b(?:for (?:example|instance)|in practice|such as|(?:amount|cost) of|fiscal (?:impact|note))\b/i;
export function meetingPassages(turns,question=""){
  const terms=[...new Set((question.toLowerCase().match(/[a-z-]{3,}|\d+/g)||[])
    .filter(w=>!["who","was","how","what","would","which","the","did","discuss","this","and","meeting","notes","for"].includes(w)))].slice(0,12);
  const pool=[];
  for(const [i,turn] of turns.entries()){
    const sentences=turn.text.replace(/\s+/g," ").split(/(?<=[.?!])\s+(?=[A-Z0-9"'])/);
    for(let sentence of sentences){
      while(sentence.length>=12){
        const end=sentence.length<=410?sentence.length:Math.max(200,sentence.lastIndexOf(" ",410));
        const text=sentence.slice(0,end).trim();
        sentence=sentence.slice(end).trim();
        if(text.length<12)continue;
        const label=meetingKind(text);
        const match=terms.filter(t=>text.toLowerCase().includes(t)).length;
        const score=match*30+Number(effect.test(text))*15+Number(illustration.test(text))*8-Number(procedure.test(text))*12+
          Number(/\b(?:bill|amendment|resolution|funding|proposal|budget|require|policy|recommend|concern|vote|substitute|program|change|committee|spend)\b/i.test(text))*7+
          Math.min(3,text.length/65)-Number(/^(?:thank|okay|welcome|good morning|our next speaker|can you hear)/i.test(text))*10;
        pool.push({text,seconds:turn.seconds,turn:i,label,score});
      }
    }
  }
  const selected=[];
  const seen=new Set();
  const add=p=>{if(!seen.has(p.text)){selected.push(p);seen.add(p.text)}};
  const ranked=[...pool].sort((a,b)=>b.score-a.score);
  for(const kind of ["Decision","Follow-up","Discussion"]){
    for(const p of ranked.filter(p=>p.label===kind).slice(0,kind==="Discussion"?10:6))add(p);
  }
  for(let i=0;i<8&&pool.length;i++)add(pool[Math.floor(i*pool.length/8)]);
  return selected.sort((a,b)=>a.turn-b.turn);
}
export function transcriptExtracts(passages){
  const entries=[];
  for(const [label] of tasks.meeting.groups){
    const candidates=passages.filter(p=>p.label===label&&(label!=="Discussion"||p.text.length>35))
      .sort((a,b)=>b.score-a.score).slice(0,label==="Discussion"?3:2).sort((a,b)=>a.turn-b.turn);
    for(const p of candidates)entries.push({label,quote:p.text,analysis:p.text,seconds:p.seconds,turn:p.turn,extract:true,index:1});
  }
  if(!entries.length&&passages.length){
    const p=passages[0];
    entries.push({label:"Discussion",quote:p.text,analysis:p.text,seconds:p.seconds,turn:p.turn,extract:true,index:1});
  }
  return entries;
}
export const noFinding=label=>({
  Decision:"No decision could be confirmed in the excerpts.",
  "Follow-up":"No follow-up could be confirmed in the excerpts.",
  Answer:"I couldn’t confirm an answer from the selected passages."
})[label]||"No supporting passage found.";

export function transcriptBills(turns){
  const bills=new Map();
  for(const [i,{text,seconds}] of turns.entries()){
    const names=/\b(HB|SB|HR|SR|(?:House|Senate)\s+(?:Bill|Resolution))\s*(?:no\.?|number|#|-)?\s*([1-9][0-9]{0,4})(?:[\s-]*(EX\d*))?\b/gi;
    for(const m of text.matchAll(names)){
      const id=m[1].toUpperCase().split(/\s+/);
      // A caption boundary can separate the special-session suffix from its number.
      const next=!text.slice(m.index+m[0].length).trim()&&turns[i+1]?.text.match(/^\s*(EX\d*)\b/i);
      const suffix=m[3]||next?.[1]||"";
      const bill=(id.length===1?id[0]:id[0][0]+id[1][0])+m[2]+suffix.toUpperCase();
      if(!bills.has(bill)&&bills.size<80)bills.set(bill,{bill,seconds});
    }
  }
  return [...bills.values()];
}

export function buildNotes(turns){
  const entries=transcriptExtracts(meetingPassages(turns));
  return {entries,bills:transcriptBills(turns)};
}
