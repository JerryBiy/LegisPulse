# Phase 1 verification · 1 January 2027

**Disposition** · Local rehearsal passed. Hold production. Read Guide.md for permissions, callable interfaces, replay and rollback.

| Check | Result | Evidence |
|---|---|---|
| Lockfile reinstall | Pass | 619 app packages and one isolated staging dependency, lifecycle scripts disabled |
| Build and lint | Pass | Existing large bundle warning remains |
| Node test runner | 25 passed, 0 failed | Five existing X movement checks, three provider and archive checks, sixteen database cases plus the enclosing rehearsal |
| Browser | Pass | Synthetic Edge session, 1440 × 940 and 390 × 844, external page requests blocked |
| Worker and Edge | Limited | Node syntax checked, TypeScript transpilation produced zero syntax diagnostics, authorization RPC tested in PostgreSQL. No Docker, Deno runtime or live stream |
| Offline server smoke | Pass | Team page 200, manual LC and X jobs 401, offline model route 503, unknown API route 404 |
| Client bundle scan | Pass for listed strings | No old OpenAI, LegiScan or Open States Vite key names, service role variable, prompt preview or direct OpenAI and LegiScan API host in built JS. This was a targeted check, not a secret inventory. |
| TypeScript check | Existing failures | 454 compared with 457 at the base. Zero additional diagnostics after excluding line positions and normalizing two reordered union types |
| Phase 0 probes | 16 of 22 passed | Previously 15. The conflicting upstream ID case now passes. Three LC suffix cases, an ambiguous chamber, a missing intermediate version and the distinction between an empty and unreadable agenda remain unresolved. |
| npm advisory entries | App 4, worker 0 | App has 2 moderate and 2 low. Review the included audit and dependency notes. |

## Reconciliation

All listed counts and fingerprints of the selected original identity, owner and reference fields matched before migration, after migration, after recovery and after reapplication. The fixture has 5 users, 2 teams, 4 memberships, 10 personal bill rows, 5 personal follows, 2 team follows, 2 original notes, 1 chat message, 1 object metadata row, 1 legacy transcript and 12 shared bill rows. Twelve identities cover HB, HR, SB and SR at number 10 over two GA sessions and one disabled synthetic jurisdiction. The ownerless transcript stayed in quarantine.

The browser test starts in Personal, chooses River, switches to analyst and the regular session, confirms the team memo and absence of the private draft, switches to Pine and checks the memo disappears, then removes River membership via the owner RPC. It verifies the revoked office is gone after focus, checks dashboard, tracking, comparison and lists, saves synthetic rich text in a personal bill, verifies the stored analysis under the original account and confirms another account sees no row. Mobile checks use the other owner.

## Limits

No existing project data was copied. Platform contracts are simulated on PostgreSQL 17. Browser sign-in is a fixture session. Database access is exercised under PostgreSQL roles. Hosted access, migrations against the actual drifted schema, file byte delivery, old URLs and CDN expiry, Realtime, third-party data, email, model responses, full app parity, concurrent load and deployed workers are unverified. No production change was requested or made. The six older content-processing failures are separate from the 25 passing Node checks.
