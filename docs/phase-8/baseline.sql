-- Read-only counts and dataset fingerprints. No office, identity or email fields.
with identifiers as (
 select b.state, b.session_id, s.year_start, s.is_special, b.bill_number, b.payload->>'bill_type' stored,
   case when b.bill_number ~ '^[HS]B[0-9]+[A-Z]*$' then 'bill'
        when b.bill_number ~ '^[HS]R[0-9]+[A-Z]*$' then 'resolution' end predicted
 from public.legislative_bill_cache b join public.bill_session_sync_state s using(state,session_id)
 where b.state='GA'
)
select state,session_id,year_start,is_special,
case when year_start<2023 then 'development' when year_start<2025 then 'validation' else 'holdout' end as split,
 count(*) as n, count(*) filter(where predicted='bill') bills,count(*) filter(where predicted='resolution') resolutions,
 count(*) filter(where predicted is null) abstained,count(*) filter(where predicted is distinct from stored) mismatches,
 md5(string_agg(bill_number||':'||coalesce(stored,'?'),',' order by bill_number)) fingerprint
 from identifiers group by state,session_id,year_start,is_special order by year_start,session_id;
