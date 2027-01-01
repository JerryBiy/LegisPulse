# Phase 2 · Legislative workspace

## Using Home

Open **Workspace setup** on Home to choose a permitted office or personal workspace, work profile and Georgia session together. The panel links to team creation or invitations, priority settings and optional workflows. The same three selectors in the context bar save immediately. The database still determines membership, permissions and availability. A profile changes presentation and ordering only.

| Profile | First on Home | Further review |
| --- | --- | --- |
| Legislative staff | Open tasks and items needing attention | Office watchlist, personal tracking, meetings and shared work |
| Representative | Recorded House actions, tracking and LC changes | Upcoming hearings and personal calendar events |
| Senator | Recorded Senate actions, tracking and LC changes | Hearings, committee assignments and comparison |
| Analyst | Version checks, missing source information and approved priority matches | Research sources, comparisons and tracking |

Bill search uses the selected session's loaded working copies. It accepts numbers with or without spaces, title, action or committee. Each priority links to the bill in the same session. Priority labels describe evidence in that record. A change of LC number is a reason to compare texts. It does not establish a textual difference, a future vote or passage. Only saved priorities with personalization enabled influence topic ranking.

When the archive is empty, Home offers **Check for bills** and a short list of other populated sessions with counts. The user must explicitly switch sessions. Failed requests have an independent error and retry path. Refreshing a failed panel leaves navigation and account controls usable.

## Route and migration map

| Navigation | Paths |
| --- | --- |
| Home | `/`, `/Home` |
| Legivo | `/Legivo` and **Ask Legivo** in the global bar |
| Intelligence | `/Dashboard`, `/BillForm`, `/TrackedBills`, `/Comparison`, `/Committees`, `/XFeed`. The `/TwitterFeed` alias remains valid. |
| Meetings | `/Calendar`, `/MeetingWorkspace`, `/MeetingIntelligence` |
| Workspace | `/Workspace`, `/Team`, `/EmailLists` |
| Knowledge | `/Knowledge` |
| Automations | `/Automations` |
| City pilot | `/Civic` for Atlanta |
| Settings | `/Settings`, `/Preferences` |

Select a group title for its main page or expand its chevron for the nested pages. The Legivo side panel passes the page and validated same-session identifiers. It excludes unrelated URL parameters, private questions and team identifiers. A change of session removes incompatible identifiers. A meeting workspace with a fixed session returns to Calendar before a manual switch.

The default build enables Home and the new shell. Set `VITE_PULSE_2=false` and rebuild to restore the earlier shell and Dashboard at the root. The old page paths are registered in both modes. Set `VITE_MUNICIPAL_ENABLED=false` to remove only the city navigation and route. These are presentation flags. They make no database changes. Keep the matching backend permissions and migrations in place during a UI rollback.

## Implementation and verification

The shell reuses the app's React Router, scoped TanStack Query clients, Supabase SDK, existing Radix sidebar, sheet, select and popover components, Tailwind and Lucide icons. Local style tokens and responsive rules are in `src/components/experience/experience.css`. The setup form, professional ordering and date verification are application-specific. There are no new runtime dependencies.

The [Georgia General Assembly committee directory](https://www.legis.ga.gov/committees/house/87) distinguishes its session IDs from LegiScan IDs. An observed directory of 23 entries mapped 2025–26 regular to 1033 and 2026 special to 1034. No 2027–28 match was present at the check. The app reads the directory at runtime. It does not substitute the earlier session's records if a mapping is missing.

The [public calendar](https://www.legis.ga.gov/schedule/all) has meetings without explicit session identifiers. Home, Calendar and Committees share the directory's special-session years and floor-day boundary checks. The regular January LD1 restart is excluded from inferred called-session windows. These windows remain an inference from published floor schedules. Missing special boundaries leave that session's unverified meetings hidden. A rescheduled or withdrawn event can disappear from a refreshed range. Events use their upstream identity, time and agenda URL for agenda extraction. The time grid reserves an hour when no end time is published. That estimate is hidden in displayed end times.

Live public checks returned 74 committees for each mapped session, 45 regular-session bills for committee 87 and [HB 44](https://www.legis.ga.gov/legislation/69341) document 229893 with the published LC suffix. The March 4–7, 2026 query returned 55 events. All six January 12–13 records stayed in the regular session. The June 17–23 special window matched 22 of 23 events after excluding interim study work. One House agenda URL with an HTML ampersand failed until decoded. These are dated observations of upstream coverage, never fallback application data.

Run `node --test staging/experience.test.mjs staging/georgia-calendar.test.mjs` for eight isolated checks, then `node staging/probes.cjs` for existing tracking, agenda, special-session and version regressions. The checks use synthetic responses, including two same-day Rules meetings, separate agendas, a rescheduled meeting identity, LC suffixes and rejection of conflicting sessions.

## Browser review checklist

- Use Tab to reach **Skip to content**, expand a navigation group, and toggle the rail with Ctrl+B or Command+B. Escape should close each sheet and return focus. Confirm controls are usable with a 390-pixel viewport and desktop widths.
- With the same account and session, move from staff to representative and analyst. Verify ordering changes, source records remain within scope and the profile grants no additional access.
- Open a populated archive, search for a bill, inspect it and test personal tracking and office sharing. Verify personal and team notes remain separated after a workspace switch.
- Check empty, offline and unavailable-session states separately. Verify the original dashboard and meeting links, notification actions, sign-out, and the optional feature flags.
- Use the project's staging browser run for screenshots and end-to-end workflow checks. The isolated Node checks do not verify visual layout or deployment.
