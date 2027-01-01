import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {buildProviderHandler,providerSettings} from './providers.js';
import viteConfig from '../vite.config.js';
import {refreshArchive} from './archive.js';

const env={LEGISCAN_API_KEY:'server-only',OPENSTATES_API_KEY:'server-only',
 OPENAI_API_KEY:'server-only',PULSE_AI_ENABLED:'true',PULSE_ARCHIVE_ENABLED:'true',LEGISCAN_SESSION_ID:'999'};
const ctx={principal:'synthetic', selected:{state:'GA',session_id:999},sessions:[{state:'GA',session_id:999}]};
async function call(kind,data,opts={}) {
 const send=opts.send||(()=>Response.json({status:'OK'}));
 const handle=buildProviderHandler({env:opts.env||env,authenticate:async()=>opts.ctx||ctx,send});
 const multipart=data instanceof FormData?new Response(data):null;
 const req=Readable.from([Buffer.from(multipart?await multipart.arrayBuffer():JSON.stringify(data))]);
 req.headers={authorization:opts.auth??'Bearer test-only','content-type':multipart?.headers.get('content-type')||'application/json'};
 req.method='POST';
 const response={headers:{},status:200,setHeader(k,v){this.headers[k]=v},writeHead(n){this.status=n},end(raw){this.body=JSON.parse(raw)}};
 await handle(req,response,kind);
 assert.equal(response.headers['Cache-Control'],'no-store');
 return response;
}
test('Render transitions provider configuration without exposing any provider key to Vite',async()=>{
 const legacy={RENDER:'true',VITE_LEGISCAN_API_KEY:'fixture',VITE_OPENSTATES_API_KEY:'fixture',VITE_OPENAI_API_KEY:'fixture'};
 const server=providerSettings(legacy);
 for(const name of ['LEGISCAN_API_KEY','OPENSTATES_API_KEY','OPENAI_API_KEY']) {
   assert.equal(server[name],'fixture');
   assert.ok(!viteConfig.envPrefix.some(prefix=>('VITE_'+name).startsWith(prefix)));
   assert.equal(providerSettings({...legacy,[name]:'rotated'})[name],'rotated');
   assert.equal(providerSettings({...legacy,[name]:''})[name],'');
   assert.equal(providerSettings({...legacy,RENDER:'false'})[name],undefined);
 }
 assert.equal((await call('analysis',{prompt:'test'},{env:server})).status,503);
 assert.equal((await call('legiscan',{operation:'getSessionList'},{env:server})).status,200);
});
test('Provider endpoints require authenticated, approved scope and server configuration',async()=>{
 assert.equal((await call('analysis',{prompt:'test'},{auth:''})).status,401);
 assert.equal((await call('analysis',{prompt:'test'},{ctx:{}})).status,403);
 assert.equal((await call('analysis',{prompt:'test'},{env:{PULSE_OFFLINE:'true'}})).status,503);
 assert.equal((await call('analysis',{prompt:'test'},{env:{}})).status,503);
 assert.equal((await call('legiscan',{operation:'getMasterList',params:{id:882}})).status,403);
 assert.equal((await call('legiscan',{operation:'other'})).status,400);
 assert.equal((await call('openstates',{path:'https://fixture.invalid'})).status,400);
 assert.equal((await call('openstates-graphql',{query:'mutation {}'})).status,400);
});
test('Provider keys stay on server. Caller cannot choose a model or redirect traffic',async()=>{
 let sent;
 const capture=(url,init)=>{sent={url:new URL(url),init};return Response.json({status:'OK'})};
 const response=await call('legiscan',{operation:'getMasterList',params:{id:999,key:'unknown',state:'ZZ'}},{send:capture});
 assert.equal(response.status,200);
 assert.equal(sent.url.host,'api.legiscan.com');
 assert.equal(sent.url.searchParams.get('key'),env.LEGISCAN_API_KEY);
 assert.equal(sent.url.searchParams.get('state'),'GA');
 assert.ok(!JSON.stringify(response.body).includes('server-only'));
 assert.equal((await call('analysis',{prompt:'draft',model:'unapproved'},{send:capture})).status,200);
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
test('Server archive validates provider directory and item identity before publishing',async()=>{
 const source=(sid=999)=>url=>Response.json(url.searchParams.get('op')==='getSessionList'?
   {status:'OK',sessions:[{session_id:999,state:'GA',session_name:'Regular'}]}:
   {status:'OK',masterlist:{session:{session_id:sid},1:{number:'HB 12',bill_id:345,title:'Example'}}});
 let published=0;
 const publish=(s,bills)=>{published++;assert.equal(s.session_id,999);assert.equal(bills[0].chamber,'house');assert.equal(bills[0].bill_number,'HB12')};
 await refreshArchive({env,send:source(),publish});
 await assert.rejects(refreshArchive({env,send:source(997),publish}),/Inconsistent/);
 await assert.rejects(refreshArchive({env:{...env,PULSE_OFFLINE:'true'},send:source(),publish}),/disabled/);
 assert.equal(published,1);
});
