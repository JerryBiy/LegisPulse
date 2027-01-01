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
 const req=Readable.from([Buffer.from(JSON.stringify(data))]);
 req.headers={authorization:opts.auth??'Bearer test-only'};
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
 assert.equal(JSON.parse(sent.init.body).model,'gpt-4o');
 assert.equal(sent.init.headers.Authorization,'Bearer server-only');
 const failure=await call('analysis',{prompt:'test'},{send:()=>new Response('private detail',{status:500})});
 assert.equal(failure.status,502);
 assert.ok(!JSON.stringify(failure.body).includes('private detail'));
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
