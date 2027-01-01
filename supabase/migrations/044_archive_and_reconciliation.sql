-- Reconcile existing references without changing their public keys.
begin;
-- Unknown or partial bill references remain owned by their original principal.
with refs as (
 select 'bill' kind, concat_ws(':',user_id,id) k,state,session_id,bill_number,legiscan_id from public.bills
 union all select 'personal_track',concat_ws(':',user_id,bill_id),state,session_id,bill_number,legiscan_id from public.tracked_bill_ids
 union all select 'team_track',id::text,state,session_id,bill_number,legiscan_id from public.team_bills
 union all select 'metadata',concat_ws(':',user_id,state,session_id,bill_number),state,session_id,bill_number,legiscan_id from public.user_bill_metadata
)
insert into pulse.quarantine(kind,legacy_key,reason)
 select kind,k,'missing or conflicting official link' from refs r
 where not exists(select from pulse.items i where i.state=r.state and i.session_id=r.session_id
  and i.item_type||i.identifier=upper(regexp_replace(r.bill_number,'[[:space:]]','','g'))
  and (r.legiscan_id is null or r.legiscan_id=i.upstream_id))
 on conflict do nothing;

-- An archive job has no browser principal. Only the server credential can call this entry point.
create function public.publish_ga_archive(p_session jsonb,p_records jsonb) returns integer
 language plpgsql security definer set search_path='' as $$
declare sid bigint:=(p_session->>'session_id')::bigint; n integer:=jsonb_array_length(p_records);
begin
 if p_session->>'state' is distinct from 'GA' or coalesce(sid,0)<=0 or coalesce(n,0) not between 1 and 50000
 then raise exception 'Invalid source scope'; end if;
 perform pg_advisory_xact_lock(sid);
 if exists(select from jsonb_array_elements(p_records) b where b->>'state' is distinct from 'GA'
   or (b->>'session_id')::bigint is distinct from sid or coalesce(b->>'bill_number','') !~ '^(HB|SB|HR|SR)[0-9]+[A-Z]*$'
   or coalesce(b->>'legiscan_id','') !~ '^[0-9]+$' or exists(
     select from pulse.items i where i.state='GA' and i.session_id=sid and
      ((i.item_type||i.identifier=b->>'bill_number')<>(i.upstream_id=b->>'legiscan_id'))
   )) then raise exception 'Invalid source identity' using errcode='23514'; end if;
 insert into public.bill_session_sync_state(state,session_id,session_name,year_start,year_end,is_special,is_prior,is_sine_die,dataset_hash,bill_count)
 values('GA',sid,p_session->>'session_name',(p_session->>'year_start')::integer,(p_session->>'year_end')::integer,
  coalesce((p_session->>'is_special')::boolean,false),coalesce((p_session->>'is_prior')::boolean,false),
  coalesce((p_session->>'is_sine_die')::boolean,false),p_session->>'dataset_hash',n)
 on conflict(state,session_id) do update set session_name=excluded.session_name,year_start=excluded.year_start,
 year_end=excluded.year_end,is_special=excluded.is_special,is_prior=excluded.is_prior,is_sine_die=excluded.is_sine_die,
 dataset_hash=excluded.dataset_hash,bill_count=n,last_synced_at=now();
 insert into public.legislative_bill_cache(state,session_id,bill_number,legiscan_id,payload)
 select 'GA',sid,b->>'bill_number',b->>'legiscan_id',b from jsonb_array_elements(p_records) b
 on conflict(state,session_id,bill_number) do update set payload=excluded.payload,updated_at=now()
 where legislative_bill_cache.legiscan_id=excluded.legiscan_id;
 if (select count(*) from public.legislative_bill_cache where state='GA' and session_id=sid)<>n
 then raise exception 'Incomplete source dataset' using errcode='23514';end if;
 insert into pulse.audit(event,record_key) values('source.published','GA:'||sid||':'||n);
 return n;
end $$;
revoke all on function public.publish_ga_archive(jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.publish_ga_archive(jsonb,jsonb) to service_role;

-- Lock the principal and use the confirmed account address in place of client claims.
create function pulse.profile_binding() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='UPDATE' and old.id is distinct from new.id then raise exception 'Immutable identity' using errcode='42501';end if;
 if auth.uid() is not null then
  if new.id<>auth.uid() then raise exception 'Access denied' using errcode='42501';end if;
  select u.email into new.email from auth.users u where u.id=auth.uid();
 end if;
 return new;
end $$;
create trigger pulse_profile_identity before insert or update on public.profiles for each row execute function pulse.profile_binding();
revoke all on function pulse.profile_binding() from public,anon,authenticated;
-- Grant changes have a separate audit trail, including grants managed by operators.
create function pulse.grant_event() returns trigger language plpgsql security definer set search_path='' as $$
declare g pulse.grants:=coalesce(new,old);
begin
 insert into pulse.audit(actor,team_id,event,record_key) values(auth.uid(),
 (select team_id from public.team_members where id=g.membership),'grant.'||lower(tg_op)||'.'||g.action,g.membership||':'||g.resource);
 return null;
end $$;
create trigger pulse_record_grants after insert or update or delete on pulse.grants for each row execute function pulse.grant_event();
revoke all on function pulse.grant_event() from public,anon,authenticated;
commit;
