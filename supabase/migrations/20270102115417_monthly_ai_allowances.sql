-- USD millionths. Private plan assignments apply immediately. UTC months
-- advance without a reset job. Individual request content is never recorded.
create table pulse.ai_plans (
  plan text primary key check (plan ~ '^[a-z][a-z0-9_-]{0,31}$'),
  limit_micros bigint not null check (limit_micros between 0 and 1000000000000)
);
insert into pulse.ai_plans values ('starter',10000000);
create table pulse.ai_assignments (
  principal uuid primary key references auth.users(id) on delete cascade,
  plan text not null references pulse.ai_plans(plan)
);
create table pulse.ai_months (
  principal uuid not null references auth.users(id) on delete cascade,
  period date not null,
  used_micros bigint not null default 0 check(used_micros>=0),
  reserved_micros bigint not null default 0 check(reserved_micros>=0),
  primary key(principal,period)
);
create table pulse.ai_holds (
  ticket uuid primary key default gen_random_uuid(),
  principal uuid not null,
  period date not null,
  kind text not null check(kind in ('legivo','analysis','speech','transcribe')),
  amount bigint not null check(amount>0),
  started_at timestamptz not null default now(),
  foreign key(principal,period) references pulse.ai_months(principal,period) on delete cascade
);
create index ai_holds_month_idx on pulse.ai_holds(principal,period);
create index ai_assignments_plan_idx on pulse.ai_assignments(plan);
alter table pulse.ai_plans enable row level security;
alter table pulse.ai_assignments enable row level security;
alter table pulse.ai_months enable row level security;
alter table pulse.ai_holds enable row level security;
revoke all on pulse.ai_plans,pulse.ai_assignments,pulse.ai_months,pulse.ai_holds from public,anon,authenticated,service_role;

create function public.ai_monthly_usage() returns jsonb language sql stable security definer set search_path='' as $$
  with current_account as (
    select auth.uid() as principal,date_trunc('month',now() at time zone 'UTC')::date as period
  )
  select jsonb_build_object('plan',p.plan,'month',c.period,
    'resets_at',(c.period + interval '1 month') at time zone 'UTC',
    'limit_micros',p.limit_micros,'used_micros',coalesce(m.used_micros,0),
    'reserved_micros',coalesce(m.reserved_micros,0))
  from current_account c
  left join pulse.ai_assignments a using(principal)
  join pulse.ai_plans p on p.plan=coalesce(a.plan,'starter')
  left join pulse.ai_months m on m.principal=c.principal and m.period=c.period
  where c.principal is not null
$$;

create function public.reserve_ai_cost(p_user_id uuid,p_kind text,p_amount bigint)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  v_period date:=date_trunc('month',now() at time zone 'UTC')::date;
  ceiling bigint;
  result uuid;
begin
  if p_user_id is null or p_amount is null or p_amount not between 1 and 1000000000000 then
    raise exception 'Invalid reservation';
  end if;
  select p.limit_micros into strict ceiling from pulse.ai_plans p
    where p.plan=coalesce((select a.plan from pulse.ai_assignments a where a.principal=p_user_id),'starter');
  if p_amount>ceiling then return null; end if;
  -- The conditional increment is rechecked under the same row lock across servers.
  insert into pulse.ai_months(principal,period,reserved_micros) values(p_user_id,v_period,p_amount)
    on conflict(principal,period) do update
      set reserved_micros=pulse.ai_months.reserved_micros+excluded.reserved_micros
      where pulse.ai_months.used_micros+pulse.ai_months.reserved_micros+excluded.reserved_micros<=ceiling;
  if not found then return null; end if;
  insert into pulse.ai_holds(principal,period,kind,amount)
    values(p_user_id,v_period,p_kind,p_amount) returning ticket into result;
  return result;
end
$$;

create function public.finish_ai_cost(p_ticket uuid,p_amount bigint)
returns boolean language plpgsql security definer set search_path='' as $$
declare h pulse.ai_holds%rowtype;
begin
  if p_amount is null or p_amount<0 then raise exception 'Invalid settlement'; end if;
  delete from pulse.ai_holds where ticket=p_ticket returning * into h;
  if not found then return false; end if;
  -- Include the full reported cost even in case of a price discrepancy.
  update pulse.ai_months set reserved_micros=reserved_micros-h.amount,used_micros=used_micros+p_amount
    where principal=h.principal and period=h.period;
  return true;
end
$$;
revoke all on function public.ai_monthly_usage() from public,anon,authenticated,service_role;
grant execute on function public.ai_monthly_usage() to authenticated;
revoke all on function public.reserve_ai_cost(uuid,text,bigint),public.finish_ai_cost(uuid,bigint) from public,anon,authenticated,service_role;
grant execute on function public.reserve_ai_cost(uuid,text,bigint),public.finish_ai_cost(uuid,bigint) to service_role;
