/* Legislative regression checks. Run from the trusted checkout after npm ci.
   Extract only named pure declarations with the project's TypeScript parser.
   The repo modules, client startup and jobs are never imported. */
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm')
const ts = require(require.resolve('typescript',{paths:[process.cwd()]}))
const f = require('./fixtures.json')
const assert = require('node:assert/strict')
const out=[]
function pick(file,names,provided={}) {
  const src=ts.createSourceFile(file,fs.readFileSync(file,'utf8'),ts.ScriptTarget.Latest,true)
  const wanted=names.split(' '), code=[]
  for(const node of src.statements){
    const id=ts.isVariableStatement(node)?node.declarationList.declarations[0].name.getText(src):ts.isFunctionDeclaration(node)?node.name?.text:null
    if(wanted.includes(id)) code.push(node.getText(src).replace(/^export\s+/, ''))
  }
  assert.equal(code.length,wanted.length,file+' declaration mismatch, inspect the revision')
  return vm.runInNewContext(code.join('\n')+'\n;({'+wanted.join(',')+'})',provided,{timeout:1000})
}
async function check(label,expected,fn){
  try{
    const actual=JSON.parse(JSON.stringify(await fn()))
    out.push({label,result:JSON.stringify(actual)===JSON.stringify(expected)?'PASS':'FAIL',expected,actual})
  }catch(e){out.push({label,result:'ERROR',message:e.message})}
}
async function run(){
const a=pick('src/api/apiClient.js','DEFAULT_STATE requireSessionId normalizeBillNumber makeBillRef')
const b=pick('src/pages/TrackedBills.jsx','extractBillNum PRIMARY_KEYS categoryForPrefix rangeIndexForNum rangeBounds')
const g=pick('src/services/legisGa.js','VERSION_LC_REGEX extractVersionLc versionChamber CHAMBER isPositiveSessionId getMeetingProviderSessionId normalizeMeeting meetingTitle meetingDateKey deriveSpecialSessionWindows isInterimStudyMeeting filterMeetingsForSession')
const l=pick('src/services/legiscanMapping.js','extractLCNumber')
const s=pick('server/lcRecheck.js','LC_REGEX extractLcFromName')
const c=pick('src/pages/Comparison.jsx','mergeGaLcIntoVersions')
const {transcriptBills}=pick('supabase/functions/meeting-sweep/notes.js','transcriptBills')
const m=pick('src/services/meetingIntel.js','BILL_RE billKey prettyBill extractBillNumbers matchTrackedBills parseAgendaBills',{transcriptBills,extractTextFromPdfUrl:async()=>{throw Error('synthetic offline failure')},console:{warn(){}}})
const n=pick('src/services/meetingWorkflow.js','normalizeMeetingBillNumber validSessionId meetingWorkspaceUrl',{URLSearchParams})
await check('I1 legacy references without upstream IDs remain distinct',6,()=>new Set(f.items.map(([state,sessionId,billNumber])=>a.makeBillRef({state,sessionId,billNumber}))).size)
await check('I2 invalid session rejected',true,()=>{try{a.requireSessionId(0);return false}catch{return true}})
await check('I3 folder prefixes',['HB','HR','SB','SR'],()=>f.items.slice(0,4).map(x=>b.categoryForPrefix(b.extractBillNum(x[2]).prefix)))
await check('I4 dynamic bucket indices',f.ranges.map(x=>x[1]),()=>f.ranges.map(x=>b.rangeIndexForNum(x[0])))
await check('I5 same upstream ID attached to conflicting item types must separate or reject',true,()=>{try{return new Set(['HB10','SB10'].map(billNumber=>a.makeBillRef({sessionId:9001,legiscanId:'conflict',billNumber}))).size===2}catch{return true}})
await check('V1 GA version labels',f.lc,()=>f.lc.map(x=>g.extractVersionLc(x)))
await check('V2 Node collector labels',f.lc,()=>f.lc.map(x=>s.extractLcFromName(x)))
for(const [i,x] of f.lc.entries())await check('V3.'+(i+1)+' LegiScan text '+x,x,()=>l.extractLCNumber('Section header '+x+'\nHouse Bill'))
await check('V4 no chamber inference from bare S alone without corroboration',null,()=>g.versionChamber(f.lc[0]))
await check('V5 missing middle document must not label A as B',true,()=>{const pair=c.mergeGaLcIntoVersions(f.scanNewest,f.gaAscending);return pair[0].lc===f.gaAscending[2].lc && (!pair[1].lc||pair[1].lc===f.gaAscending[0].lc)})
const windows=g.deriveSpecialSessionWindows(f.special)
const records=[...f.meetings,...f.special]
await check('S1 regular excludes special interval',[51,52],()=>g.filterMeetingsForSession(records,{isSpecialSession:false},windows).map(x=>x.id))
await check('S2 special retains its two floor events',2,()=>g.filterMeetingsForSession(records,{isSpecialSession:true},windows).length)
await check('S3 missing LD1 fails closed',0,()=>g.filterMeetingsForSession(records,{isSpecialSession:true},[]).length)
await check('A1 two same-day Rules IDs and separate links',[2,2],()=>{const x=f.meetings.map(v=>g.normalizeMeeting(v,500));return [new Set(x.map(v=>v.id)).size,new Set(x.map(v=>v.agendaUrl)).size]})
await check('A2 text extraction per agenda',f.meetings.map(x=>x.expected),()=>f.meetings.map(v=>m.extractBillNumbers(v.text)))
await check('A3 only tracked bills named on agenda',[['HB10'],['SB20']],()=>f.meetings.map(v=>m.matchTrackedBills(m.extractBillNumbers(v.text),['HB10','SB20','HB77'])))
await check('A4 parse failure distinguishable from an empty agenda',true,async()=>{try{const v=await m.parseAgendaBills(f.meetings[0].agendaUri);return !Array.isArray(v)||v.length!==0}catch{return true}})
await check('N1 normalized meeting-note bill key','HB10',()=>n.normalizeMeetingBillNumber(' hb 10 '))
await check('N2 workspace link preserves session and meeting','/MeetingWorkspace?meetingId=51&sessionId=9001&state=GA',()=>n.meetingWorkspaceUrl(f.meetings[0],9001))
await check('V6 align actual LC text with skipped document', ['Senate',null],()=>{
 const versions=['LC 52 3000SCS','LC 52 1000'].map(header=>({lc:l.extractLCNumber(header+'\nHouse Bill')}))
 return c.mergeGaLcIntoVersions(versions,f.gaAscending).map(row=>row.chamber)
})
await check('V7 no label from position alone',null,()=>c.mergeGaLcIntoVersions([{doc_id:99}],f.gaAscending)[0].lc)
await check('V8 duplicate LC does not infer chamber',null,()=>c.mergeGaLcIntoVersions([{lc:f.gaAscending[1].lc}], [f.gaAscending[1],f.gaAscending[1]])[0].chamber)
await check('V9 slash suffix survives', 'LC 82 1010S/HS',()=>l.extractLCNumber('LC 82 1010S / HS'))
await check('V10 substitute marker without a chamber stays unknown',null,()=>g.versionChamber('LC 82 1010S'))
await check('A5 valid agenda with no bills',[],async()=>{
 const parser=pick('src/services/meetingIntel.js','BILL_RE billKey prettyBill extractBillNumbers parseAgendaBills',{transcriptBills,extractTextFromPdfUrl:async()=>'Committee announcements'})
 return parser.parseAgendaBills(f.meetings[0].agendaUri)
})
await check('A6 unreadable agenda with no text reports failure',true,async()=>{
 const parser=pick('src/services/meetingIntel.js','BILL_RE billKey prettyBill extractBillNumbers parseAgendaBills',{transcriptBills,extractTextFromPdfUrl:async()=>''})
 try {await parser.parseAgendaBills(f.meetings[0].agendaUri);return false}catch{return true}
})
await check('A7 spoken and printed special-session bills retain EX',["SB 3EX","HB 89EX"],
 ()=>m.extractBillNumbers("SB 3 EX, Senate Bill number 3 EX and House Bill 89 EX."))
for(const r of out)console.log(r.result,r.label,r.result==='PASS'?'':JSON.stringify(r))
console.log(out.length,'checks,',out.filter(x=>x.result==='PASS').length,'passed,',out.filter(x=>x.result==='FAIL').length,'failed,',out.filter(x=>x.result==='ERROR').length,'errors. Database checks run separately.')
if(out.some(x=>x.result!=='PASS'))process.exitCode=1
}
run().catch(e=>{console.error(e);process.exitCode=2})
