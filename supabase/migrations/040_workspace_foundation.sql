-- Phase 1. Apply only to a reconciled staging copy after 039.
begin;
create schema pulse;
revoke all on schema pulse from public, anon;
grant usage on schema pulse to authenticated, service_role;
alter default privileges in schema pulse revoke execute on functions from public;

-- Each existing team initially forms its own boundary. Never infer an office from email or job title.
create table pulse.organizations (
  id uuid primary key, name text not null, provisional boolean not null default true
);
create table pulse.workspaces (
  team_id uuid primary key references public.teams on delete cascade,
  organization_id uuid not null references pulse.organizations, unique(organization_id,team_id)
);
create table pulse.jurisdictions (code text primary key, label text not null,enabled boolean not null default false);
insert into pulse.jurisdictions values ('GA','Georgia',true);
-- Reuse bill_session_sync_state as the authoritative session registry.
create table pulse.contexts (
  principal uuid primary key references auth.users on delete cascade,
  team_id uuid references pulse.workspaces on delete set null,
  profile text not null check(profile in ('representative','staff','analyst','senator')),
  state text not null references pulse.jurisdictions, session_id bigint not null,
  foreign key(state,session_id) references public.bill_session_sync_state(state,session_id)
);
create table pulse.roles (code text primary key, capabilities text[] not null);
insert into pulse.roles values
 ('owner','{read,collaborate,track,upload,manage,roles}'),
 ('admin','{read,collaborate,track,upload,manage}'),
 ('manager','{read,collaborate,track,upload}'),
 ('editor','{read,collaborate,track,upload}'),
 ('member','{read,collaborate}'),('viewer','{read}');
-- Keep the legacy role column for owner/member compatibility. Roles cannot be assigned by the client.
alter table public.team_members add column access_role text not null default 'member' references pulse.roles,
  add column invite_expires_at timestamptz;
update public.team_members set invite_expires_at=now()+interval '7 days' where status='pending';
create table pulse.grants (
  membership uuid references public.team_members on delete cascade,
  action text check(action in ('track','upload','export','ai_read','notify')),
  resource text not null default '*', expires_at timestamptz,
  primary key(membership,action,resource)
);
create table pulse.audit (
  id bigint generated always as identity primary key, happened_at timestamptz default now(),
  actor uuid, team_id uuid, event text not null, record_key text, outcome text not null default 'ok'
);
create table pulse.quarantine (
  kind text, legacy_key text, reason text not null, primary key(kind,legacy_key)
);
create table pulse.items (
  id uuid primary key default gen_random_uuid(),state text not null, session_id bigint not null,
  item_type text not null check(item_type in ('HB','SB','HR','SR')),
  origin_chamber text generated always as (case left(item_type,1) when 'H' then 'house' else 'senate' end) stored,
  identifier text not null check(identifier ~ '^[0-9]+[A-Z]*$'), upstream_id text not null,
  foreign key(state,session_id) references public.bill_session_sync_state(state,session_id),
  unique(state,session_id,item_type,identifier),unique(state,session_id,upstream_id)
);
create function pulse.provision_workspace() returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into pulse.organizations(id,name) values(new.id,new.name);
  insert into pulse.workspaces values(new.id,new.id);
  return new;
end $$;
create trigger pulse_provision after insert on public.teams for each row execute function pulse.provision_workspace();
insert into pulse.organizations(id,name) select id,name from public.teams;
insert into pulse.workspaces select id,id from public.teams;
insert into pulse.quarantine select 'team',id::text,'missing owner' from public.teams where created_by is null;
insert into pulse.quarantine
select 'membership',m.id::text,'unresolved identity, duplicated membership or conflicting owner'
from public.team_members m join public.teams t on t.id=m.team_id where m.status='active' and
 (m.user_id is null or (m.role='owner' and m.user_id is distinct from t.created_by)
  or exists(select from public.team_members b where b.id<>m.id and b.status='active'
    and b.team_id=m.team_id and b.user_id=m.user_id));
-- Preserve existing collaboration rights explicitly without granting office administration.
insert into pulse.grants(membership,action)
 select m.id,g.action from public.team_members m cross join (values ('track'),('upload')) g(action)
 where m.role='member' and m.status='active' and not exists
 (select from pulse.quarantine q where q.kind='membership' and q.legacy_key=m.id::text);

create function pulse.register_item(s text,sid bigint,b text,u text) returns void
language plpgsql security definer set search_path='' as $$
declare v text:=upper(regexp_replace(b,'[[:space:]]','','g')); reason text; k text:=concat_ws(':',s,sid,b,u);
begin
 if v is null or v !~ '^(HB|SB|HR|SR)[0-9]+[A-Z]*$' or nullif(trim(u),'') is null
    or not exists(select from public.bill_session_sync_state where state=s and session_id=sid) then
   reason:='unknown session, item type or provider identity';
 else
   insert into pulse.items(state,session_id,item_type,identifier,upstream_id)
     values(s,sid,left(v,2),substr(v,3),u) on conflict do nothing;
   if not exists(select from pulse.items where state=s and session_id=sid and upstream_id=u
      and item_type||identifier=v) then reason:='provider identity conflicts with existing item'; end if;
 end if;
 if reason is not null then
   insert into pulse.quarantine values('item',k,reason) on conflict do nothing;
 end if;
end $$;
select pulse.register_item(state,session_id,bill_number,legiscan_id) from public.legislative_bill_cache;
create function pulse.index_item() returns trigger language plpgsql security definer set search_path='' as $$
begin
 perform pulse.register_item(new.state,new.session_id,new.bill_number,new.legiscan_id);
 return new;
end $$;
create trigger pulse_item after insert or update of state,session_id,bill_number,legiscan_id on public.legislative_bill_cache
 for each row execute function pulse.index_item();
create view public.legislative_identities with (security_invoker=true) as
 select id,state,session_id,item_type,origin_chamber,identifier,upstream_id from pulse.items;
revoke all on public.legislative_identities from anon,authenticated,public;
grant select on public.legislative_identities to authenticated;

-- Use database membership every time. A profile is only a preference.
create function pulse.member_role(t uuid) returns text language sql stable security definer set search_path='' as $$
 select case when team.created_by=auth.uid() then 'owner' else m.access_role end
 from public.teams team join public.team_members m on m.team_id=team.id
 where team.id=t and m.status='active' and m.user_id=auth.uid()
 and team.created_by is not null and not exists(select from pulse.quarantine q
 where q.kind='membership' and q.legacy_key=m.id::text)
 and exists(select from auth.users u where u.id=auth.uid() and u.email_confirmed_at is not null)
 limit 1
$$;
create function pulse.allowed(t uuid,a text,r text default '*') returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select from pulse.contexts c join pulse.roles role on role.code=pulse.member_role(t)
 where c.principal=auth.uid() and c.team_id=t
 and coalesce(nullif(current_setting('request.headers',true),'')::jsonb->>'x-legispulse-team',t::text)=t::text
 and (a=any(role.capabilities)
 or exists(select from pulse.grants g join public.team_members m on m.id=g.membership
  where m.user_id=auth.uid() and m.status='active' and m.team_id=t
   and g.action=a and g.resource in ('*',r) and (g.expires_at is null or g.expires_at>now()))))
$$;
create or replace function public.get_my_team_ids() returns setof uuid language sql stable
security definer set search_path='' as $$
 select c.team_id from pulse.contexts c where principal=auth.uid() and pulse.allowed(c.team_id,'read')
$$;
create or replace function public.get_my_owned_team_ids() returns setof uuid language sql stable
security definer set search_path='' as $$
 select t from public.get_my_team_ids() t where pulse.allowed(t,'roles')
$$;
create function public.pulse_context() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 if auth.uid() is null or not exists(select from auth.users where id=auth.uid() and email_confirmed_at is not null)
 then raise exception 'Verified session required' using errcode='42501'; end if;
 select jsonb_build_object(
 'principal',auth.uid(),'selected', (select jsonb_build_object('team_id',c.team_id,'state',c.state,
 'session_id',c.session_id,'profile',c.profile) from pulse.contexts c where c.principal=auth.uid()
 and (team_id is null or pulse.allowed(team_id,'read'))),
 'workspaces', coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'name',t.name,'organization',w.organization_id,
 'office',o.name,'access',pulse.member_role(t.id),'abilities',array(select a from
 unnest(array['read','collaborate','upload','track','manage','roles','export','ai_read','notify']) a
 where pulse.allowed(t.id,a))) order by t.name,t.id)
 from public.teams t join pulse.workspaces w on t.id=w.team_id join pulse.organizations o on o.id=w.organization_id
 where pulse.member_role(t.id) is not null),'[]'::jsonb),
 'sessions',coalesce((select jsonb_agg(jsonb_build_object('session_id',s.session_id,'state',s.state,
 'session_name',s.session_name,'year_start',s.year_start,'year_end',s.year_end,'special',s.is_special,
 'prior',s.is_prior,'dataset_hash',s.dataset_hash,'bill_count',s.bill_count)
 order by s.year_start desc nulls last,s.session_id desc) from public.bill_session_sync_state s
 join pulse.jurisdictions j on s.state=j.code and j.enabled),'[]'::jsonb)) into result;
 return result;
end $$;
create function public.set_pulse_context(p_team uuid,p_state text,p_session bigint,p_profile text)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or (p_team is not null and pulse.member_role(p_team) is null)
 or p_profile not in ('representative','staff','analyst','senator')
 or not exists(select from public.bill_session_sync_state s join pulse.jurisdictions j
 on s.state=j.code where s.session_id=p_session and j.code=p_state and j.enabled)
 then raise exception 'Context unavailable' using errcode='42501'; end if;
 insert into pulse.contexts values(auth.uid(),p_team,p_profile,p_state,p_session)
 on conflict(principal) do update set team_id=excluded.team_id,state=excluded.state,
 session_id=excluded.session_id,profile=excluded.profile;
 insert into pulse.audit(actor,team_id,event,record_key) values(auth.uid(),p_team,'context.selected',p_state||':'||p_session);
 return public.pulse_context();
end $$;

-- No direct writes to internal state. Even direct grants are protected by RLS.
do $$ declare n text;
begin
 foreach n in array array['organizations','workspaces','jurisdictions','contexts','items','roles','grants','quarantine','audit'] loop
 execute format('alter table pulse.%I enable row level security',n);
 execute format('revoke all on pulse.%I from public,anon,authenticated',n);
 end loop;
end $$;
create policy read_items on pulse.items for select to authenticated using (auth.uid() is not null);
grant select on pulse.items to authenticated;
revoke execute on all functions in schema pulse from public,anon,authenticated;
grant execute on function pulse.allowed(uuid,text,text) to authenticated;
revoke all on function public.pulse_context(), public.set_pulse_context(uuid,text,bigint,text) from public,anon;
grant execute on function public.pulse_context(), public.set_pulse_context(uuid,text,bigint,text) to authenticated;
commit;
