# LegisPulse · Phase 1 deployment and testing

**Existing Supabase project and Render Web Service · 1 January 2027**

The existing project is the approved pre-launch testing backend. Render uses `main`. Phase 1 started from `0779605`. Never point the local fixture loader at hosted Supabase.

### Hosted migration record

The hosted catalog already had the post-039 tables and keys. Historical migration records end at 033. The deployed recovery migration is `20270101060732_legispulse_pre_phase1_recovery`, followed by `20270101062056_legispulse_phase1_040_through_045`. The latter applies 040 through 045 in one transaction with reconciliation assertions and rolled-back synthetic checks. Treat these versions as applied. Never push the numbered repository migrations blindly to this project.

The restricted `legispulse_pre_phase1` schema contains copies of the 31 application tables, original definitions, access rules, account references and file metadata. This same-project recovery copy excludes Auth credentials, secrets and file bytes. Keep it inaccessible to API roles. Review retention before onboarding real users. The three original uploads were backed up separately. For recovery, compare keys in an isolated database and reapply missing records under current access rules. Preserve newer writes, revocations and the private chat bucket.

Post-migration verification matched all recorded data except the two attempt timestamps maintained by the running X scheduler. The hosted check used two temporary identities to verify owner access, mismatched office headers, outsider rejection and read restrictions. It rolled back all test records. Cached legacy public file responses may persist independently of Storage policy.

### Service configuration

Keep the Node web service and Supabase project paired. Use the public URL and publishable key for browser authentication. Keep service and provider secrets on the server. Rotate legacy browser credentials as described in the README. Set the worker and transcription function to use the same `TRANSCRIBE_SHARED_SECRET`. The legacy hosted LC function and the Node job both require an explicit Georgia and LegiScan session mapping. Use only one scheduler for each job. The Edge LC function is a legacy deployment outside the original source tree. The Node implementation is maintained in `server/lcRecheck.js`.

## What to try

A staging project has its own database, settings and test accounts. A Git branch keeps code changes separate. A Supabase branch is a separate database environment within a project. A Git branch alone cannot prevent the app using a live database. This rehearsal uses local code, an in-memory PostgreSQL database and five fictional accounts. The preview uses the real React build and a limited local API adapter. Never serve the preview on a public network or put real data in it.

1. Open the preview at [Team](http://127.0.0.1:59997/Team?fixture=2) with the local server running. This user belongs to River and Pine. Choose River office, Policy analyst and the regular session. Team Notes shows a River memo. The private draft stays with the author.
2. Select Pine. The River memo disappears. Switching work profile changes the suggestion and preserves the member's access level. Switch to the special session to see a separate bill set.
3. Visit Tracked Bills, Senate Bills, the first range, View Details and Edit. Save a synthetic draft. Open [River owner](http://127.0.0.1:59997/Team?fixture=1) in a separate browser profile. Changing a role clears individual grants. Removing membership blocks new database access immediately. The screen refreshes on focus, pageshow or a 15-second timer. A copied or previously downloaded file cannot be recalled.
4. [Pine owner](http://127.0.0.1:59997/Team?fixture=3) and accounts 4 and 5 cover owner, outsider and invite scenarios. Fixture 4 requests a mayor profile in metadata. This never enables mayor functionality. Session and profile are per account, including across devices. An office header can narrow requests when tabs disagree. The authorized context in PostgreSQL controls access.
5. Stop with Ctrl+C to discard the in-memory database. Restarting regenerates fixtures. The test driver starts its own preview on the same port, so stop a manual preview first.

### Reproduce from the staged source

Use a fresh, unlinked copy with Node 24 and npm. The checked versions were Node 24.22.3 and npm 10.9.4. Do not copy any .env files or project credentials. These commands are for PowerShell in the project root.

```powershell
npm ci --ignore-scripts --no-audit --no-fund
npm ci --prefix staging --ignore-scripts --no-audit --no-fund
$env:VITE_SUPABASE_URL='http://127.0.0.1:59997'
$env:VITE_SUPABASE_ANON_KEY='synthetic-audit-only'
$env:VITE_LEGISCAN_ENABLED='false'
$env:VITE_OPENSTATES_ENABLED='false'
$env:VITE_AUTO_SYNC='false'
$env:PULSE_OFFLINE='true'
npm run build
npm run lint
npm run typecheck
npm test
node staging/local.mjs
```

With an existing Playwright installation resolvable from Node, run `node staging/browser.cjs`. Set BROWSER_PATH to a local Edge or Chromium executable if required. The driver intercepts external page traffic and uses no real sign-in. The test command runs the Node and database suites and then the legislative checks in staging/probes.cjs. The preview handles selected workflows only. Unimplemented reads return empty results and unsupported writes are denied. Use the database test suite for file and background policies.

## Permissions

Every shared action requires an active, verified, non-quarantined membership and the selected office. Session-bound collaboration also requires the selected state and session. GA is the only enabled jurisdiction. A provisional organization initially maps to exactly one team. The directory can represent multiple teams in an organization. Never group existing teams by email, employer or display name. The professional profile is a preference saved with the selected context and supplies suggested work only.

| Resource or operation | Personal or outsider | Viewer | Member | Editor or manager | Admin | Owner |
|---|---|---|---|---|---|---|
| Own profile, private notes and tracking | Own | Own | Own | Own | Own | Own |
| Shared bills, team notes, retained chat and linked downloads | Denied | Read | Read | Read | Read | Read |
| Post, comment, create and edit own team note | Denied | Denied | Yes | Yes | Yes | Yes |
| Track for team and upload | Denied | Grant only | Grant only | Yes | Yes | Yes |
| Invite or remove regular members | Denied | Denied | Denied | Denied | Yes | Yes |
| Approve code joins, rename, change roles, remove admins | Denied | Denied | Denied | Denied | Denied | Yes |
| Team note export, AI evidence and notification retrieval | Denied | Grant only | Grant only | Grant only | Grant only | Grant only |
| Write shared sources or invoke worker authority | Denied | Denied | Denied | Denied | Denied | Denied |

- Existing active regular members receive explicit track and upload grants to preserve their previous access. New members get collaboration by default. Editors and managers currently share capabilities. Operators manage time-limited grants in the private schema. A resource grant can name one note or use a wildcard. Roles do not imply arbitrary exports. A user with read access can still copy information they see.
- The existing join code creates an approval request. An invitation targets a verified email, expires after seven days, is individually accepted and cannot be reused. Removing the member clears the active office and cascades their grants. Pending invitations existing at migration receive a seven-day window. Legacy owner departure transfers to the earliest remaining member or deletes the empty team. Review the last-owner deletion policy before any release.
- Private and team notes use separate rows, immutable scope and separate comment chains. Sharing creates a copy after confirmation. A pre-existing shared copy is never replaced implicitly. Downloads require a matching sender, workspace, retained message and object path. The bucket is private with a 10 MiB limit. Historical URL strings resolve through authenticated downloads. Do not assume historical public copies disappeared from caches.
- Personal follow alerts and team follow alerts retain the original preference checks. The selected session and a current personal or office follow control visibility of X early alerts. The evidence notification permission covers any future sharing of note content. No outbound delivery is implemented by this phase.
- Existing transcripts default to private. Missing ownership is quarantined. Transcript segments and favorites inherit parent access. The worker checks the original requesting principal before claiming or posting and the database checks service inserts. Model text prompts are user-supplied. The generic provider route has no privileged record retrieval. Future evidence tools must use the scoped RPC and enforce grants.

## Contracts and switches

| Interface | Contract |
|---|---|
| `pulse_context()` | Authenticated, verified principal, allowed office directory, selected context and authorized session list. Returning no selection triggers setup. Multiple offices start personal. A missing approved session blocks the app until a trusted import is available. |
| `set_pulse_context(p_team,p_state,p_session,p_profile)` | Team UUID or null, registered state and session, staff, representative, senator or analyst. Returns the verified snapshot. Invalid choices fail. |
| `invite_workspace_member`, `accept_workspace_invite`, `set_workspace_role`, `remove_team_member` | Team and email, invitation UUID, membership UUID and access role, or membership UUID respectively. Legacy create, code approval, decline, leave, rename and chat signatures remain. Direct roster writes and accept-all are disabled. |
| `legislative_identities` | UUID and unique state, session, type and identifier with derived origin chamber. The scoped upstream ID remains an alias. New client references contain the number with prefix and optional provider ID. Original bill IDs, URLs and tracking references remain in place. Unknown and conflicting legacy links get review entries. |
| `get_team_bills_data` | Official projected fields for selected team and session. Personal bill drafts and AI annotations are excluded. Actual private working copies remain user-owned. |
| `workspace_evidence(p_team,p_note,p_action,p_query)` | Invoker rights, current note access and action grant. Supports read, search, export, ai_read and notify, with a limit of 50. |
| `/api/providers/{legiscan,openstates,openstates-graphql,analysis,speech}` | Same-origin POST with bearer authentication, verified server context, bounded input, timeout, allowed destinations and per-process limits. Server keys stay off the client. Errors exclude upstream response content. Speech uses multipart audio. Provider failures remain visible. |
| `publish_ga_archive` | Service-only atomic import via server/archive.js. Validates GA directory, session, item identities and count. No deletion on partial lists. Existing normalization is shared with manual refresh. The operator configures one explicit session per invocation. Browser calendar observations and bill enrichments are personal. |
| `pulse_worker_authorized(p_id)` | Service-only boolean for a recording. Worker and Edge require TRANSCRIBE_SHARED_SECRET. Check service URL, gateway settings and secrets together in separate hosted staging before enabling. Manual LC and X jobs require their respective secret headers. |

The example environment disables outbound work. PULSE_OFFLINE blocks Node jobs, provider calls and the worker. PULSE_AI_ENABLED and PULSE_ARCHIVE_ENABLED require explicit opt-in. VITE_LEGISCAN_ENABLED, VITE_OPENSTATES_ENABLED and VITE_AUTO_SYNC are public controls. Do not use a flag to bypass database policy. The local preview also blocks network resources via a browser policy. For a separately authorized integration test, the Vite route for /api/providers points to the Node host on loopback port 4001. The Node host must be configured separately. Never place a provider or service credential in a VITE variable.

## Migration and recovery

1. **Inventory first.** Local tests provision platform contracts and replay 37 historical repository scripts on an empty, disposable database. Never run that bootstrap on an existing database. The previously observed hosted ledger has gaps for 034–039 even though matching objects exist. Migration 035 is destructive and 037 can replace a table. Compare a protected backup's actual tables, policies, functions, grants, indexes, publications, extensions, bucket and scheduled writers with the expected baseline before considering any migration.
2. **Prepare an isolated restore.** Disable network jobs, realtime consumers, external notifications and privileged writers. Preserve a pre-change database snapshot, configuration manifest, object backups, privilege inventory and deployed application revision. Verify scope and restore rights. The local rehearsal uses synthetic records and storage metadata only.
3. **Apply in order only to a reconciled staging database.** 040 provisions directories and identity aliases. 041 scopes collaboration. 042 secures files and recordings. 043 separates personal observations from shared writers. 044 reconciles references and adds the trusted importer and audit triggers. 045 enforces session and management controls. Each file is transactional. Stop on any error, keep traffic closed and restore the snapshot if an earlier file committed.
4. **Reconcile.** Compare before/after counts and sorted fingerprints of the ownership and key fields defined in staging/rls.test.mjs. Check one organization mapping per existing team, distinct canonical item tuples, no conflicting aliases, stable links and unchanged owner keys. Review pulse.quarantine by kind in a restricted administrator session. Missing data cannot be inferred by selecting the newest Georgia session. Resolve records only from verified provider IDs and owner review. Preserve unmatched records and the audit trail.
5. **Recover.** The automated test restores the compressed PostgreSQL data directory, checks the original schema and fingerprints and repeats the migration. For a future hosted rehearsal, stop writes, preserve any post-snapshot changes separately, restore to an isolated target, pair it with the original application, reconcile fingerprints and replay subsequent revocations, holds and deletions. Keep the bucket private and external sends off. Verify object bytes and legacy public URL denial before any traffic. Restoring insecure permissions is never a release plan.
6. **Release checks.** Verify Auth, PostgREST, Storage, CORS, Realtime, Edge and Node behavior in the designated project, including active-tab revocation, cache expiry, the Georgia connector, provider credentials, background writer ownership and outbound controls. Use synthetic accounts and avoid external sends during testing.

## Dependencies and known limitations

The implementation keeps Supabase Auth and JS, PostgreSQL row security, React Query, React 18, existing routes, the bill mapping code and the Node server. PGlite 0.3.16 is an isolated Apache-2.0 test dependency selected for PostgreSQL 17 compatibility without Docker. Real Supabase gateway, Storage and Realtime behavior is outside this simulation. The router was moved to 7.18.8 and the editor to the maintained React 18-compatible MIT wrapper react-quill-new 3.7.0 and Quill 2.0.2. Two unused direct dependencies, jsPDF and Zod, had no imports in this revision and were removed. The worker uses a Node 24 base, a lockfile install and distribution packages. The image was not built here.

The initial audit found 33 app entries, including 3 critical and 18 high, and one high worker entry. The app, staging and worker lockfiles now report zero npm audit entries. Sucrase 3.35.1 eliminates the old glob dependency. Pinning the editor wrapper and its compatible Quill release avoids the flagged Quill 2.0.3 package. This is a version selection and does not establish an upstream security fix. Editor input, changed content and displayed content are filtered through the existing HTML allowlist. Recheck before upgrading. The project still uses checkJs for the entire source tree. Component annotations reuse the corresponding React and Radix props and refs.

References include [Supabase row security](https://supabase.com/docs/guides/database/postgres/row-level-security), [Storage controls](https://supabase.com/docs/guides/storage/security/access-control), [Vite advisory](https://github.com/advisories/GHSA-p4f5-76q4-ffq7), [React Router upgrade](https://reactrouter.com/upgrading/v6), [Quill wrapper](https://github.com/VaguelySerious/react-quill), [Quill advisory](https://github.com/advisories/GHSA-v3m3-f69x-jf25) and [PGlite](https://github.com/electric-sql/pglite).
