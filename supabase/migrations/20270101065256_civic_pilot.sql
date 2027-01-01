-- Only the currently selected Georgia session. The city views never grant office access.
begin;
create function public.atlanta_state_items(p_session bigint)
returns table(bill_number text, title text, source_url text, last_action text, checked timestamptz, reason text)
language sql stable security invoker set search_path='' as $$
  select b.bill_number, b.payload->>'title', b.payload->>'url', b.payload->>'last_action', b.updated_at,
    case when b.payload->>'title' ~* 'city of atlanta|atlanta city|atlanta public schools'
      then 'Atlanta named' when b.payload->>'title' ~* 'MARTA|metropolitan atlanta rapid transit'
      then 'Regional transit' else 'Municipal scope' end
  from public.legislative_bill_cache b
  where b.state='GA' and b.session_id=p_session and (select pulse.in_session('GA',p_session))
    and b.payload->>'title' ~* 'city of atlanta|atlanta city|atlanta public schools|\yMARTA\y|metropolitan atlanta rapid transit|municipalities|municipal corporations'
    and b.bill_number ~ '^[HS]B[0-9]+[A-Z]*$'
  order by case when b.payload->>'title' ~* 'city of atlanta|atlanta city|atlanta public schools' then 0
       when b.payload->>'title' ~* 'MARTA|metropolitan atlanta rapid transit' then 1 else 2 end,
       b.bill_number limit 60
$$;
revoke all on function public.atlanta_state_items(bigint) from public,anon;
grant execute on function public.atlanta_state_items(bigint) to authenticated;
notify pgrst,'reload schema';
commit;
