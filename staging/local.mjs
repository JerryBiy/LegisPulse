// Loopback-only preview of the built app. No external service, provider, or account.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { baseline, migrate, seed, request } from './database.mjs'

export const origin='http://127.0.0.1:59997'
const user=n=>'10000000-0000-4000-8000-00000000000'+n
const profile=n=>({id:user(n),email:'person'+n+'@example.invalid',email_confirmed_at:'2026-01-02T00:00:00Z',user_metadata:{name:'Fixture '+n},name:'Fixture '+n})
const auth=n=>({user:profile(n),access_token:'synthetic-'+n,refresh_token:'local-only',expires_in:7200,
  token_type:'bearer',expires_at:Math.floor(Date.now()/1000)+7200})
const assets=new URL('../dist/',import.meta.url)
const list=['x_feed_sync_state','x_posts','x_bill_movements','teams','bills','legislative_bill_cache','team_bills','tracked_bill_ids','bill_session_sync_state','meeting_notes','ga_meeting_briefs',
 'meeting_note_comments','meeting_transcripts','notifications','team_chat_messages','user_bill_metadata','meeting_observations',
 'meeting_agenda_workspaces','meeting_agenda_items']
const pick=(p,key)=>p.get(key)?.replace(/^eq\./,'')
async function query(db,n,url,body,method,team) {
 const name=url.pathname.split('/').at(-1)
 const run=(sql,...values)=>request(db,user(n),sql,values,team)
 const rpc=async(sql,...args)=>(await run('select '+sql+' as result',...args))[0].result
 if (url.pathname.startsWith('/auth/'))return profile(n)
 if (name==='email_lists')return (await import('./workflowsPreview.mjs')).emailPreview({body,url,method,run})
 if (name==='workflow_center') return rpc('workflow_center($1,$2)', body.p_action, JSON.stringify(body.p_body||{}))
 if (/^(pulse_research|research_|pulse_version_changes)/.test(name)) {
   const {knowledgePreview}=await import('./knowledgePreview.mjs')
   return knowledgePreview({name,body,url,method,run,rpc})
 }
 if (name==='atlanta_state_items') return run('select * from atlanta_state_items($1)',body.p_session)
 if (name==='ai_monthly_usage') return rpc('ai_monthly_usage()')
 if (name==='pulse_context') return rpc('pulse_context()')
 if (name==='set_pulse_context') return rpc('set_pulse_context($1,$2,$3,$4)',body.p_team,body.p_state,body.p_session,body.p_profile)
 if (name==='get_team_chat_messages')return run('select * from get_team_chat_messages($1)',body.p_team_id)
 if (name==='get_my_pending_invites')return run('select * from get_my_pending_invites()')
 if (name==='get_team_member_profiles')return run('select * from get_team_member_profiles($1)',body.p_team_id)
 if (name==='get_team_bills_data')return run('select * from get_team_bills_data($1,$2,$3)',body.p_state,body.p_session_id,body.p_bill_numbers)
 if (name==='send_team_chat_message' && !body.p_attachment_url)return run('select * from send_team_chat_message($1,$2)',body.p_team_id,body.p_message)
 if (name==='hydrate_cached_session_bills')return rpc('hydrate_cached_session_bills($1,$2)',body.p_state,body.p_session_id)
 if (name==='create_team')return run('select * from create_team($1)',body.p_name)
 if (name==='join_team_by_code')return rpc('join_team_by_code($1)',body.p_code)
 if (name==='invite_workspace_member')return run('select * from invite_workspace_member($1,$2)',body.p_team,body.p_email)
 if (name==='accept_workspace_invite')return rpc('accept_workspace_invite($1)',body.p_invite)
 if (name==='set_workspace_role')return rpc('set_workspace_role($1,$2)',body.p_member,body.p_role)
 if (name==='remove_team_member')return rpc('remove_team_member($1)',body.member_id)
 if (name==='leave_my_team')return rpc('leave_my_team($1)',body.p_team_id)
 if (name==='rename_team')return rpc('rename_team($1,$2)',body.p_team_id,body.p_name)
 if (name==='approve_join_request')return rpc('approve_join_request($1)',body.p_member_id)
 if (name==='decline_join_request')return rpc('decline_join_request($1)',body.p_member_id)
 if (name==='decline_my_team_invite')return rpc('decline_my_team_invite($1)',body.invite_id)
 if (name==='user_bill_metadata'&&method==='POST'&&body.analysis)
   return run('insert into user_bill_metadata(user_id,state,session_id,bill_number,analysis) values(auth.uid(),$1,$2,$3,$4) on conflict(user_id,state,session_id,bill_number) do update set analysis=excluded.analysis returning *',body.state,body.session_id,body.bill_number,JSON.stringify(body.analysis))
 if(name==='tracked_bill_ids'&&method==='POST')return run('insert into tracked_bill_ids(user_id,bill_id,state,session_id,bill_number,legiscan_id) values(auth.uid(),$1,$2,$3,$4,$5) on conflict do nothing',body.bill_id,body.state,body.session_id,body.bill_number,body.legiscan_id)
 if(name==='tracked_bill_ids'&&method==='DELETE')return run('delete from tracked_bill_ids where user_id=auth.uid() and state=$1 and session_id=$2 and bill_number=$3',...['state','session_id','bill_number'].map(k=>pick(url.searchParams,k)))
 if (!['GET','HEAD'].includes(method)) throw Error('Preview only')
 if (name==='profiles')return [profile(n)]
 let rows=[]
 if (name==='team_members') rows=await run('select m.*,to_jsonb(t) as teams from team_members m join teams t on t.id=m.team_id')
 else if(name==='legislative_bill_cache') rows=await run("select *,payload->>'title' as title from legislative_bill_cache")
 else if(name==='bills') rows=await run('select * from bills order by id')
 else if (list.includes(name))rows=await run('select * from public.'+name+' limit 100')
 for(const k of ['id','video_id','user_id','status','team_id','state','session_id','bill_number','visibility','author_id','created_by','role','meeting_id','workspace_id']){
   if(url.searchParams.get(k)?.startsWith('eq.')) rows=rows.filter(r=>String(r[k])===pick(url.searchParams,k))
 }
 if(name==='bills'){
   const offset=Number(url.searchParams.get('offset')||0)
   const limit=Number(url.searchParams.get('limit')||1000)
   const page=rows.slice(offset,offset+limit)
   return Object.assign(page,{total:rows.length})
 }
 return rows
}
export async function preview(){
 const db=await baseline()
 await seed(db)
 await migrate(db,'all')
 const {seedKnowledge}=await import('./knowledgePreview.mjs')
 await seedKnowledge(db)
 const server=createServer(async(req,res)=>{
  const url=new URL(req.url,origin)
  const json=(v,status=200)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(v))}
  if (req.headers.host!=='127.0.0.1:59997'||url.origin!==origin||(req.headers.origin&&req.headers.origin!==origin))return json({},403)
  res.setHeader('Cache-Control','no-store')
  res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; connect-src 'self'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-ancestors 'none'; form-action 'self'; object-src 'none'")
  try{
   const path=url.pathname
   if(path==='/api/civic/atlanta/meetings')return json(JSON.parse(await readFile(new URL('../src/data/atlantaMeetings.json',import.meta.url),'utf8')))
   if(path==='/api/updates/georgia')return json({...JSON.parse(await readFile(new URL('../src/data/georgiaPress.json',import.meta.url),'utf8')),xEnabled:false})
   if(path==='/api/civic/atlanta')return json(JSON.parse(await readFile(new URL('../src/data/atlanta.json',import.meta.url),'utf8')))
   if(path.startsWith('/api/'))return json({error:'Offline preview'},503)
   if(path.startsWith('/rest/')||path.startsWith('/auth/')){
    const n=Number(req.headers.authorization?.match(/^Bearer synthetic-([1-5])$/)?.[1])
    if (!n)return json({},401)
    let raw=''
    for await(const b of req){raw+=b;if(raw.length>16384)return json({},413)}
    const data=await query(db,n,url,raw?JSON.parse(raw):{},req.method,req.headers['x-legispulse-team'])
    if(data?.total!==undefined&&Array.isArray(data))res.setHeader('content-range','*/'+data.total)
    return json(req.headers.accept?.includes('vnd.pgrst.object') && Array.isArray(data)?data[0]||null:data)
   }
   if(path.startsWith('/storage/')||path.startsWith('/realtime/'))return json({},404)
   if(path==='/fixture.js'){
    res.setHeader('Content-Type','text/javascript')
    res.end(`const p=new URL(location.href).searchParams.get('fixture');const key='sb-127-auth-token';
    if(!localStorage.getItem(key)||p) localStorage.setItem(key,JSON.stringify((${JSON.stringify([1,2,3,4,5].map(auth))})[(Number(p)||2)-1]));
    document.addEventListener('DOMContentLoaded',()=>{const el=document.createElement('div');el.textContent='Local staging · synthetic accounts · external services off';el.style='position:fixed;bottom:0;right:0;padding:3px 12px;z-index:9000;font:12px system-ui;color:white;background:#075985;pointer-events:none';document.body.appendChild(el)})`)
    return
   }
   if(/^\/assets\/[\w.-]+\.(js|mjs|css|svg|woff2|png)$/.test(path)){
    const file=await readFile(new URL(path.slice(1),assets))
    res.setHeader('Content-Type',({'css':'text/css','js':'text/javascript','mjs':'text/javascript','svg':'image/svg+xml'})[path.split('.').at(-1)]||'application/octet-stream')
    res.end(file);return
   }
   const html=await readFile(new URL('index.html',assets),'utf8')
   res.setHeader('Content-Type','text/html; charset=utf-8')
   res.end(html.replace('<head>','<head><script src="/fixture.js"></script>'))
  }catch{json({message:'Unavailable in this local preview'},403)}
 })
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(59997,'127.0.0.1',resolve)})
 return {db,close:async()=>{server.closeAllConnections();server.close();await db.close()}}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 await preview()
 console.log('Synthetic preview only',origin+'/Team?fixture=2')
}
