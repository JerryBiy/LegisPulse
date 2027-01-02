import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {buildProviderHandler,providerSettings,passagePreview} from './providers.js';
import {billSearch,textPhrase} from '../src/lib/billSearch.js';
import viteConfig from '../vite.config.js';


const env={OPENAI_API_KEY:'server-only',PULSE_AI_ENABLED:'true'};
const ctx={principal:'synthetic', selected:{state:'GA',session_id:999},sessions:[{state:'GA',session_id:999}]};
async function call(kind,data,opts={}) {
 const send=opts.send||(()=>Response.json({status:'OK'}));
 const handle=buildProviderHandler({meter:opts.meter||((_user,_kind,send)=>send),env:opts.env||env,authenticate:async()=>opts.ctx||ctx,send,archive:opts.archive,details:opts.details});
 const multipart=data instanceof FormData?new Response(data):null;
 const req=Readable.from([Buffer.from(multipart?await multipart.arrayBuffer():JSON.stringify(data))]);
 req.headers={authorization:opts.auth??'Bearer test-only','content-type':multipart?.headers.get('content-type')||'application/json'};
 req.method='POST';
 const response={headers:{},status:200,setHeader(k,v){this.headers[k]=v},writeHead(n){this.status=n},end(raw){this.body=JSON.parse(raw)}};
 await handle(req,response,kind);
 assert.equal(response.headers['Cache-Control'],'no-store');
 return response;
}
test('Retired integrations stay disabled even with legacy secrets in the Render environment',async()=>{
 const legacy={RENDER:'true',VITE_LEGISCAN_API_KEY:'fixture',VITE_OPENSTATES_API_KEY:'fixture',VITE_OPENAI_API_KEY:'fixture'};
 const server=providerSettings(legacy);
 for(const name of ['LEGISCAN_API_KEY','OPENSTATES_API_KEY','OPENAI_API_KEY']) {
   assert.ok(!viteConfig.envPrefix.some(prefix=>('VITE_'+name).startsWith(prefix)));
   assert.equal(server[name],name==='OPENAI_API_KEY'?'fixture':undefined);
 }
 let calls=0;
 for (const kind of ['legiscan','openstates','openstates-graphql']) {
   assert.equal((await call(kind,{operation:'getSessionList'},{env:server,send:()=>{calls++}})).status,404);
 }
 assert.equal(calls,0);
 assert.equal((await call('analysis',{prompt:'test'},{env:server})).status,503);
});
test('Provider endpoints require authenticated, approved scope and server configuration',async()=>{
 assert.equal((await call('analysis',{prompt:'test'},{auth:''})).status,401);
 assert.equal((await call('analysis',{prompt:'test'},{ctx:{}})).status,403);
 assert.equal((await call('analysis',{prompt:'test'},{env:{PULSE_OFFLINE:'true'}})).status,503);
 assert.equal((await call('analysis',{prompt:'test'},{env:{}})).status,503);
 assert.equal((await call('georgia',{operation:'getMasterList',params:{id:882}})).status,403);
 assert.equal((await call('georgia',{operation:'other'})).status,400);
});
test('Provider keys stay on server. Caller cannot choose a model or redirect traffic',async()=>{
 let sent;
 const capture=(url,init)=>{sent={url:new URL(url),init};return Response.json({status:'OK'})};
 const response=await call('analysis',{prompt:'draft',model:'unapproved'},{send:capture});
 assert.equal(response.status,200);
 assert.equal(sent.url.host,'api.openai.com');
 assert.ok(!JSON.stringify(response.body).includes('server-only'));
 assert.equal(sent.init.redirect,'error');
 const chat=JSON.parse(sent.init.body);
 assert.equal(chat.model,'gpt-6-luna');
 assert.equal(chat.max_completion_tokens,4096);
 assert.equal(chat.reasoning_effort,'none');
 assert.equal(chat.temperature,undefined);
 assert.equal(chat.max_tokens,undefined);
 assert.equal(chat.response_format,undefined);
 assert.equal(sent.init.headers.Authorization,'Bearer server-only');
 const failure=await call('analysis',{prompt:'test'},{send:()=>new Response('private detail',{status:500})});
 assert.equal(failure.status,502);
 assert.ok(!JSON.stringify(failure.body).includes('private detail'));
});
test('Structured bill analysis requests JSON and preserves explicitly configured providers',async()=>{
 const payload={prompt:'Summarize a public bill.',structured:true};
 let request;
 const send=(url,init)=>{
   assert.equal(url,'https://api.openai.com/v1/chat/completions');
   request=JSON.parse(init.body);
   return Response.json({choices:[{message:{content:'{"summary":"Example"}'}}]});
 };
 const result=await call('analysis',payload,{send});
 assert.equal(result.status,200);
 assert.equal(JSON.parse(result.body.choices[0].message.content).summary,'Example');
 assert.deepEqual(request.response_format,{type:'json_object'});
 assert.match(request.messages[0].content,/JSON/);
 assert.equal((await call('analysis',payload,{env:{...env,OPENAI_MODEL:'fixture'},send})).status,200);
 assert.equal(request.model,'fixture');
 assert.equal(request.max_tokens,4096);
 assert.equal(request.reasoning_effort,undefined);
});
test('Dictation sends a server-selected model and the corresponding multipart language hint',async()=>{
 const form=new FormData();
 form.append('file',new Blob([new Uint8Array(4096)],{type:'audio/webm'}),'chunk.webm');
 form.append('language','en');
 form.append('model','untrusted');
 let count=0,body;
 const send=(url,init)=>{
   count++;
   assert.equal(url,'https://api.openai.com/v1/audio/transcriptions');
   assert.equal(init.headers.Authorization,'Bearer server-only');
   assert.equal(init.headers['Content-Type'],undefined);
   body=init.body;
   return Response.json({text:'Example'});
 };
 assert.equal((await call('speech',form,{env:{...env,PULSE_AI_ENABLED:'false'},send})).status,503);
 assert.equal(count,0);
 const result=await call('speech',form,{send});
 assert.equal(result.status,200);
 assert.deepEqual(result.body,{text:'Example'});
 assert.equal(body.get('file').size,4096);
 assert.equal(body.get('model'),'gpt-transcribe');
 assert.deepEqual(body.getAll('languages[]'),['en']);
 assert.equal(body.has('language'),false);
 assert.equal((await call('speech',form,{env:{...env,OPENAI_TRANSCRIBE_MODEL:'fixture'},send})).status,200);
 assert.equal(body.get('language'),'en');
 assert.equal(body.has('languages[]'),false);
});

test('Georgia routes resolve session-bound records before detail or PDF access without provider keys',async()=>{
 const row={legiscan_id:'144',bill_number:'HB1',ga_legislation_id:70001};
 const archive={get:async session=>({records:[row],session:{...session,dataset_hash:'verified'},stale:false}),
   find:async (_s,_client,id,number)=>String(id)===row.legiscan_id && (!number||number===row.bill_number) ? row : null};
 const details={bill:async r=>({bill_id:r.legiscan_id}),text:async(r,id)=>({doc_id:id,bill_id:r.legiscan_id})};
 const request=(operation,params={})=>call('georgia',{operation,params},{archive,details,env:{}});
 assert.equal((await request('getSessionList')).body.sessions.length,1);
 assert.equal((await request('getMasterList',{id:999})).body.records.length,1);
 const same=(await request('getMasterList',{id:999,ifHash:'verified'})).body;
 assert.equal(same.unchanged,true);
 assert.equal(same.records,undefined);
 assert.equal((await request('getBill',{sessionId:999,id:144,billNumber:'HB 1'})).body.bill.bill_id,'144');
 assert.equal((await request('getBill',{sessionId:999,id:144,billNumber:'HB2'})).status,404);
 assert.equal((await request('getBill',{sessionId:222,id:144})).status,403);
 assert.equal((await request('getBill',{sessionId:999,id:'https://invalid.example'})).status,400);
 assert.equal((await request('getBillText',{sessionId:999,id:444})).status,400);
 assert.equal((await request('getBillText',{sessionId:999,billId:144,id:444})).body.text.doc_id,444);
 assert.equal((await request('getBillText',{sessionId:999,billId:155,id:444})).status,404);
});

test("Text requests use only the active session and a bounded literal phrase",async()=>{
 const seen=[];
 const archive={search:async (s,q,p)=>{seen.push([s.session_id,q,p]);return {rows:[],total:0}},
   find:async()=>({session_id:999,bill_number:"HB10",ga_legislation_id:37})};
 const opts={env:{},archive,ctx:{...ctx,sessions:[...ctx.sessions,{state:"GA",session_id:888}]}};
 const run=(params={},operation="searchText")=>call("georgia",{operation,params:{sessionId:999,phrase:'“20-2-1185”',...params}},opts);
 assert.equal((await run()).body.total,0);
 assert.equal((await run({sessionId:888})).status,403);
 for(const params of [{phrase:"abc?private"},{phrase:'ab"zz'},{phrase:["bill"]},{page:"1"},{page:-1},{page:1.2}])
   assert.equal((await run(params)).status,400);
 assert.equal((await run({billNumber:"HB10",id:38},"previewText")).status,404);
 assert.deepEqual(seen,[[999,"20-2-1185",0]]);
 assert.equal(textPhrase(" panic   alert "),"panic alert");
 assert.equal(billSearch("Explain SB 3 EX").number,"SB3EX");
 assert.equal(billSearch("SB 3 EX",{special:true}).number,"SB3");
 assert.equal(billSearch("SB 3 EX").score({bill_number:"SB3"}),0);
});
test("Preview quotes the matched spelling and page, including after non-BMP characters",()=>{
 const first="🚦 GA records and background. ";
 const row={content:first+"Prior Panic Alert text. ",extraction:"pdf",checked:true,anchors:[{offset:0},{offset:Array.from(first).length}]};
 assert.deepEqual(passagePreview(row,"panic alert").matches,[{page:2,match:"Panic Alert",before:"Prior ",after:" text."}]);
 assert.equal(passagePreview(row,"a different topic").matches.length,0);
});

test('Monthly refusal is distinguishable for both paid provider endpoints',async()=>{
  const form=new FormData()
  form.append('file',new Blob([new Uint8Array(2048)],{type:'audio/webm'}))
  for(const [kind,payload] of [['analysis',{prompt:'test'}],['speech',form]]){
    const res=await call(kind,payload,{meter:(who,service)=>{
      assert.equal(who,ctx.principal)
      assert.equal(kind,service)
      return async()=>{throw Object.assign(Error('limit'),{status:402})}
    }})
    assert.equal(res.status,402)
    assert.equal(res.body.error,'monthly_ai_limit')
  }
})
