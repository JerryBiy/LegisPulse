# Georgia legislative data

LegisPulse uses the [Georgia General Assembly](https://www.legis.ga.gov/) for the session directory, legislation search, actions, votes, committees, calendar and PDFs. The state website can change its response format. [Georgia Commons](https://georgiacommons.org/api) provides a secondary index, roster information and text for specific document IDs. Its [coverage](https://api.georgiacommons.org/api/coverage) varies by session. Its [terms](https://georgiacommons.org/terms) describe provenance and reuse. The app uses underlying public records and links to the publisher. It excludes generated summaries.

## What happens on a refresh

1. The browser opens the selected session from Supabase. A signed-in request to `/api/providers/georgia` checks the user's current workspace and registered Georgia sessions.
2. The server resolves the official session by its year range, type and library. The internal session and the state's session can have different identifiers. For example, Georgia session 1034 lists HB 1EX. LegisPulse stores that bill as HB1 in session 2268. The regular-session HB1 has a separate record.
3. The server checks every page against the official count. Missing pages, duplicate IDs, mismatched sessions and regressing action dates stop the update. A complete secondary index can supply a reading copy. If both fail, the app flags stored records as stale. An upcoming session without a matching directory entry stays separate from the previous session.
4. The browser checks every five minutes while visible and rechecks stale data on focus or reconnect. The **Refresh selected session** control uses the same verified source. A host shares concurrent requests and reuses active snapshots for two minutes, closed ones for six hours, backup snapshots for two minutes and outage results for one minute. Georgia Commons responses can be cached for 15 minutes. The check time records retrieval, not the time of a legislative action. Hosted sleep and upstream publication delays can extend these intervals.
5. An unchanged session hash saves a second download. Changed rows use the existing personal upsert RPC, preserving IDs, notes and analysis. An unmatched historical bill stays marked as archive-only. Opening a mapped bill requests its current version list directly, independent of a full session scan. Each PDF is tied to an exact bill and document ID. The app leaves unverified dates blank.

## Hosting

No LegiScan or Open States account, SDK, key or proxy is required. Old client and server credentials for those two providers are ignored. Revoke exposed credentials at the issuer. Keep attribution for [earlier LegiScan records](https://legiscan.com/legiscan) in historical archives. The legacy column `legiscan_id` stores the stable application key. Never renumber existing references. New keys start at 8,000,000,000 plus the official legislation ID.

The browser needs the existing publishable Supabase settings. Use `VITE_GEORGIA_AUTO_SYNC=false` only when automatic checks should be paused. Old provider switches do not disable Georgia. `PULSE_OFFLINE=true` blocks live server requests and scheduled jobs. OpenAI configuration is independent.

The optional trusted writer needs `PULSE_ARCHIVE_ENABLED=true`, `SUPABASE_URL` and a server-only `SUPABASE_SERVICE_ROLE_KEY`. When enabled, the Node process checks open sessions every five minutes while awake, revisits recent closed sessions and registers unambiguous newly published sessions. Only a complete official list can update the shared archive through `publish_ga_archive`. A failed write leaves the prior archive in place. A browser cannot publish shared data. Personal refreshes work without this writer. Team-wide indexing, background workflows and Legivo's shared research corpus depend on trusted publishing. The dashboard check time can be newer than the shared archive timestamp.

For an operator-run refresh, set `PULSE_SESSION_ID` to an existing internal ID, then run `node server/archive.js`. The job prints the published count or zero for an unchanged snapshot. The optional LC scheduler additionally verifies `LEGIS_GA_SESSION_ID` against the current Georgia session. The [version worker](phase-3/Guide.md) imports selected documents for cited research. The interactive bill viewer and comparison tool retrieve exact drafts on demand.

## Release checks

For an opt-in public source check use `node staging/georgiaLive.mjs`. It verifies the complete 2026 special-session list from both sources, then retrieves one official PDF and checks it with the Legivo importer. Add `--regular` to include 2025–26 and HB 638. The check makes real public network requests and never authenticates to Supabase or calls OpenAI.

Run `npm test`, `npm run lint`, `npm run typecheck`, `npm run build` and `node staging/serverSmoke.mjs`. Use synthetic settings for offline testing. The smoke check verifies the four retired route names return HTTP 404 and checks authentication boundaries. After the owner deploys, verify a regular and a special session, a tracked bill, an older draft and the source check time. For a source incident, keep the last verified data, compare the publisher's list against the registered session and retry once the discrepancy clears.
