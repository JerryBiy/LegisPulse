// Retrieve the operative clause for each subject before filling the remaining
// context with a cross-section of the bill. No separate model call or index.
const timing=/\b(?:when|how long|dates?|deadlines?|timelines?|before|after|expir\w*|sunset\w*|ends?|starts?|begins?|until|due|effect(?:ive)?)\b/i;
const effective=/\b(?:effect(?:ive)?|commenc\w*)\b/i;
const commencement=/\b(?:(?:be(?:come)? |takes? |go(?:es)? into )(?:of full force and )?effect(?:ive)?|effective (?:on|upon|as of))\b/i;
const expiry=/\b(?:end(?:s|ing)?|expir\w*|sunset\w*|terminat\w*|until|repeal\w*)\b/i;
const duty=/\b(?:later than|prior to|shall|must|within|beginning|subject to|on or after|approval|referendum|due|by)\b/i;
const month=/\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.? \d{1,2}(?:st|nd|rd|th)?(?:,? \d{4})?\b/gi;
const interval=/\b\d+ (?:business |calendar |working )?(?:days?|weeks?|months?|years?)\b/gi;
const numeric=/\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4})\b/g;
const years=text=>text.match(/\b(?:19|20|21)\d{2}\b/g)||[];
const dates=text=>[month,interval,numeric].flatMap(pattern=>text.match(pattern)||[])
  .map(s=>s.toLowerCase().replace(/[.,]/g,"").replace(/^[a-z]{3,}/,name=>name.slice(0,3)));
const positions=text=>[month,interval,numeric].flatMap(pattern=>[...text.matchAll(pattern)].map(m=>m.index)).sort((a,b)=>a-b);
const stop=/^(?:the|for|and|but|with|this|that|what|when|which|where|who|how|why|any|all|bill|house|senate|act|would|will|does|must|should|shall|can|about|please|summarize|proposal|case|against|code|section|argument|fact|take|into|become|different|exception|other|happen|before|after|applies|apply|include|provision|there|under|from|have|long|give)$/;
const words=text=>new Set((text.toLowerCase().match(/\d{1,2}[a-z]?-\d{1,3}[a-z]?-\d+(?:\.\d+)*|[a-z]{3,}/g)||[])
  .filter(t=>!stop.test(t))
  .map(t=>t.replace(/([a-z]{3})s$/,"$1")));
const subjects=question=>[...words(question)].filter(t=>!stop.test(t)&&!timing.test(t)).slice(0,20);

function rank(passages,question){
  const terms=subjects(question);
  const timed=timing.test(question),ends=expiry.test(question),starts=effective.test(question);
  const rows=passages.map(p=>{
    const text=p.text;
    const tokens=words(text);
    const hits=terms.filter(word=>tokens.has(word));
    const dated=dates(text);
    const direct=(ends&&expiry.test(text))||(starts&&commencement.test(text));
    return {p,hits,dated,direct,operative:duty.test(text)||effective.test(text)||expiry.test(text)};
  });
  // A rare topic like "panic" distinguishes requirements that mention
  // "public schools" on many pages. Give each topic a chance to be selected.
  const weights=new Map(terms.map(t=>[t,Math.log(1+rows.length/(1+rows.filter(r=>r.hits.includes(t)).length))]));
  for(const row of rows){
    const topical=row.hits.reduce((sum,t)=>sum+weights.get(t),0);
    row.score=topical+(row.direct?8:0)+(row.dated.length?(timed?7:1):0)+(row.operative?1:0);
  }
  return {terms,rows:rows.sort((a,b)=>b.score-a.score)};
}

export function rankBillPassages(passages,question){
  const {terms,rows}=rank(passages,question);
  const best=terms.map(t=>rows.find(r=>r.hits.includes(t))).filter(Boolean);
  const relevant=rows.filter(r=>r.dated.length||r.direct||r.hits.length);
  return [...new Set([...relevant.slice(0,6),...best,...relevant].map(r=>r.p))].slice(0,terms.length||timing.test(question)?18:5);
}

// Keep adjacent dated sentences under separate passage IDs. A date in
// subsection (a) cannot then substantiate a claim about subsection (b).
export function separateDates(text){
  const offsets=positions(text),parts=[];
  let start=0;
  for(let i=1;i<offsets.length;i++){
    const boundary=text.lastIndexOf(". ",offsets[i]);
    if(boundary<=offsets[i-1]||boundary-start<12||text.length-boundary<14)continue;
    parts.push(text.slice(start,boundary+1));
    start=boundary+2;
  }
  return [...parts,text.slice(start)];
}

// Trim adjacent provisions without paraphrasing the date or its conditions.
function datedQuote(text){
  const offsets=positions(text);
  const first=offsets[0],last=offsets.at(-1);
  let start=0,end=text.length;
  for(const m of text.matchAll(/[.;]["']? (?:and |or )?(?=\(\w+\) |[A-Z])/g)){
    if(m.index<first)start=m.index+m[0].length;
    if(m.index>last){end=m.index+1;break}
  }
  return text.slice(start,end);
}

// If the model skips a requested deadline, show a directly relevant quote
// as bill text, never as an inferred answer. Ignore other dates in the bill.
export function relatedDates(passages,question,answers){
  if(!timing.test(question))return [];
  const found=new Set(answers.flatMap(e=>dates(e.analysis)));
  const {terms,rows}=rank(passages,question);
  const selected=[];
  const covered=new Set();
  for(const {p,hits,dated,direct,operative} of rows){
    if(!operative||!dated.length)continue;
    const specific=hits.length>=Math.min(2,terms.length)&&hits.length>0;
    const conditional=/\b(?:happen before|condition|approval|referendum)\b/i.test(question)&&/\bif\b.{0,95}\bapproval\b/i.test(p.text);
    if(!conditional&&!(direct&&(!terms.length||hits.length))&&!(specific&&/\b(?:later than|by|due|within|on or before)\b/i.test(p.text)))continue;
    // Retain a distinct deadline for a second topic, not every occurrence
    // of a generic word such as "school" elsewhere in the measure.
    if(!direct&&!conditional&&hits.every(t=>covered.has(t)))continue;
    for(const t of hits)covered.add(t);
    const concrete=dated.filter(d=>/\d{4}|days?|weeks?|months?|years?/.test(d));
    if(!concrete.some(d=>!found.has(d)))continue;
    for(const d of concrete)found.add(d);
    const quote=datedQuote(p.text);
    selected.push({index:1,label:"Answer",page:p.page,quote,analysis:"Bill text · “"+quote+"”",extract:true});
    if(selected.length===3)break;
  }
  return selected;
}

// Dates must be supported as a unit by this exact passage. The separately
// checked digits alone can come from different dates or the file metadata.
export function supportsBillFinding(analysis,quote,question="",passages=[]){
  const evidence=new Set([...dates(quote),...years(quote)]);
  const claimed=[...dates(analysis),...years(analysis)];
  if(claimed.some(d=>!evidence.has(d)))return false;
  // Two different duties may share a date. If the named topic in both
  // question and answer is in a different passage, don't cite this one.
  if(claimed.length&&question){
    const stated=words(analysis),cited=words(quote);
    const missing=subjects(question).filter(t=>stated.has(t)&&!cited.has(t));
    if(missing.length>=2&&passages.some(p=>{
      const other=words(p.text);
      return missing.every(t=>other.has(t));
    }))return false;
  }
  // A selected excerpt can establish what it says, never an omission from
  // the whole bill. Keep substantive prohibitions such as "does not apply".
  const omitted=/(?:\bnot|\bnever|n['’]t|\bfails? to) (?:be )?(?:explicitly |directly |clearly )?(?:say|stat|provid|giv|specif|mention|indic|identif|list|includ|address|contain|establish|show|set|found|appear|describ|disclos|report|detail|defin)\w*\b/i;
  const absent=/\b(?:no (?!later |earlier |more |less )|lacks? )(?:\w+ ){0,4}(?:date|deadline|timeline|exception|expiry|expiration|sunset|mention|indication|evidence|information|provision|reference|detail)s?\b/i;
  const unknown=/\b(?:(?:date|deadline|answer|timing) (?:is |remains )?(?:not clear|unclear|missing|absent|unspecified|unknown)|silent (?:on|about|as to))\b/i;
  return ![omitted,absent,unknown].some(pattern=>pattern.test(analysis));
}
