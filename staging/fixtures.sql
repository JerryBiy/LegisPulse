-- Synthetic only. Users 1 and 3 own separate teams. User 2 belongs to both and 4 to neither.
insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data)
select ('10000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,'person'||i||'@example.invalid',
 now(),jsonb_build_object('name','Fixture '||i,'requested_profile',(array['representative','staff','analyst','mayor','staff'])[i]) from generate_series(1,5) i;
insert into public.teams(id,name,created_by)
values ('20000000-0000-4000-8000-000000000001','River office','10000000-0000-4000-8000-000000000001'),
 ('20000000-0000-4000-8000-000000000002','Pine office','10000000-0000-4000-8000-000000000003');
insert into public.team_members(team_id,user_id,email,role)
 select t.id,u.id,u.email,case when u.id=t.created_by then 'owner' else 'member' end
 from public.teams t join auth.users u on u.id=t.created_by or u.email='person2@example.invalid';
insert into public.bill_session_sync_state(state,session_id,session_name,year_start,year_end,is_special,bill_count)
values ('GA',9001,'2025–26 Regular · fixture',2025,2026,false,4),('GA',9002,'2026 Special · fixture',2026,2026,true,4),
 ('ZZ',9001,'Unsupported fixture',2025,2026,false,4);
insert into public.legislative_bill_cache(state,session_id,bill_number,legiscan_id,payload)
select state,session_id,kind||'10',kind||session_id,jsonb_build_object('bill_number',kind||'10','legiscan_id',kind||session_id,
 'bill_type',case when right(kind,1)='R' then 'resolution' else 'bill' end,
 'chamber',case left(kind,1) when 'H' then 'house' else 'senate' end,
 'sponsor','Example member','title','Synthetic '||kind||'10 · '||session_name,
 'description','Offline staging record','status','introduced','last_action_date','2026-01-02')
 from public.bill_session_sync_state cross join (values('HB'),('HR'),('SB'),('SR')) k(kind);
insert into public.team_bills(team_id,bill_number,added_by,state,session_id,legiscan_id)
 select id,'HB10',created_by,'GA',9001,'HB9001' from public.teams;
insert into public.tracked_bill_ids(user_id,bill_id,bill_number,state,session_id,legiscan_id)
 select id,'GA:9001:SB9001','SB10','GA',9001,'SB9001' from auth.users;
insert into public.bills(id,user_id,state,session_id,bill_number,title,legiscan_id,ai_analysis,chamber,bill_type)
 select 'local-'||id,id,'GA',9001,'HB10','Local HB10','HB9001','{"private":"fixture"}','house','bill' from auth.users;
insert into public.bills(id,user_id,state,session_id,bill_number,title,legiscan_id,chamber,bill_type,status)
 select 'tracked-'||id,id,'GA',9001,'SB10','Synthetic tracked bill','SB9001','senate','bill','introduced' from auth.users;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',false);
insert into public.meeting_notes(team_id,visibility,state,session_id,meeting_id,meeting_title,meeting_start,committee_name,bill_number,body_html)
 values(null,'private','GA',9001,'demo','Synthetic hearing',now(),'Education','HB10','Private draft'),
 ('20000000-0000-4000-8000-000000000001','team','GA',9001,'demo','Synthetic hearing',now(),'Education','SB10','River team memo');
insert into storage.objects(bucket_id,name) values('team-chat-files','10000000-0000-4000-8000-000000000001/20000000-0000-4000-8000-000000000001/demo.pdf');
insert into public.team_chat_messages(user_id,team_id,message,attachment_url)
 select created_by,id,'Fixture attachment','https://fixture.invalid/storage/v1/object/public/team-chat-files/'||created_by||'/'||id||'/demo.pdf'
 from public.teams where name='River office';
insert into public.meeting_transcripts (state,session_id,meeting_id,title) values('GA',9001,'legacy','Unclassified fixture');
select set_config('request.jwt.claim.sub','',false);
