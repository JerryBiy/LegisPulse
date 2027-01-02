# Georgia updates and X

The default feed needs no account or API key. The server reads the latest 50
announcements per chamber from [House Press](https://house-press.com) and
[Senate Press](https://senatepress.net) through their public WordPress APIs.
It shares a 15-minute cache and keeps each office's last successful check on
failure. Press headlines and bill numbers are separate from bill status and X
alerts. The page links directly to both profiles and preserves saved X posts.

Run `node server/publicFeeds.js --write` to refresh the bundled public
fallbacks for press releases and Atlanta's Georgia Commons meeting indexes.
The command writes a feed only if all of its sources validated. Agenda and
minutes text is fetched on demand for meetings in those indexes.
`node server/atlanta.js --write` updates the separate city website snapshots.

## Optional paid X collection

Both the scheduler and manual endpoint skip X requests by default, even with
an existing bearer token. Enabling `X_PAID_READS_ENABLED=true` may incur
[X API usage charges](https://docs.x.com/x-api/getting-started/pricing).
Leave it off for the free setup. The steps below apply only to paid collection.

The X collector is an early-alert source only. It never writes bill status to
`public.bills` or `public.legislative_bill_cache`.

## 1. Apply the database migration

Run `supabase/migrations/038_x_feed_early_alerts.sql` in Supabase before
deploying the updated server.

## 2. Configure the Render server

Create an X developer app with access to the X API recent-post search endpoint,
then add these server-side environment variables:

```text
X_PAID_READS_ENABLED=true
X_BEARER_TOKEN=your-app-only-bearer-token
X_MONITORED_HANDLES=GAHouseHub,GASenatePress
X_PULSE_SESSION_IDS=your-current-archive-session-id
X_SYNC_INTERVAL_MS=60000
X_SYNC_SECRET=an-optional-manual-trigger-secret
```

`X_BEARER_TOKEN` and `SUPABASE_SERVICE_ROLE_KEY` must never use a `VITE_`
prefix. They are server secrets.

When `X_PULSE_SESSION_IDS` is blank, the collector uses the existing
`PULSE_SESSION_ID`. If regular and special sessions are both active, list
both verified archive IDs or deploy with the currently active one. Posts that
cannot be assigned safely are stored in `x_unmatched_posts` for retry instead
of being guessed into a session.

## 3. Verify the connection

The scheduler runs shortly after server startup and then at the configured
interval. An administrator can also trigger it manually:

```text
POST /api/x-feed-sync
x-x-sync-secret: your-X_SYNC_SECRET
```

Check the latest run:

```sql
select *
from public.x_feed_sync_state
where state = 'GA';
```

Check session-scoped detections:

```sql
select
  movement.session_id,
  movement.bill_ref,
  movement.movement_type,
  post.account_handle,
  post.posted_at,
  post.content
from public.x_bill_movements as movement
join public.x_posts as post
  using (state, session_id, post_id)
order by post.posted_at desc;
```
