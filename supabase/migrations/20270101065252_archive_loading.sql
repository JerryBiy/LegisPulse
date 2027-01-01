-- Stable, index-ordered reads of a user's session. Existing unique keys allow null numbers.
set local lock_timeout='4s';
create index if not exists bills_session_page_idx on public.bills(user_id,state,session_id,id);
