# Atlanta municipal pilot

Open City pilot with the Georgia session selected. Atlanta is the only supported municipality. The initial view shows meetings. Choosing a priority view opens its starting evidence. All five views are prioritization options for an existing signed-in user. They do not create titles, office membership or elevated rights.

| View | Starting evidence | Review action |
|---|---|---|
| Mayor | Atlanta ordinances | Compare with a state bill and prepare an executive task |
| City Council | Agenda entries and committee links | Compare two records and prepare meeting questions |
| Analyst | Budget ordinances, exhibits and book links | Verify assumptions against a Georgia source and prepare a fiscal brief |
| Government affairs | Council activity | Choose an authorized office and create a private follow-up for that workspace |
| Agency | Recent resolution references | Verify responsibilities before scheduling implementation work |

The signed-in workspace and session remain visible. Private tasks use the existing workflow service. Each office used for client work must have its own memberships. This pilot has no nested client tenancy, confidential city-record import, cross-state comparison, verified grants, ordinance text redlines, new regulatory feed, or automated deadline interpretation. Wider rollout needs pilot-user validation and permissioned data sources.

## Source register

- [Georgia Commons ordinance records](https://georgiacommons.org/cities/atlanta/ordinances) supply the government portal’s status and dates. The read-only service also links the city’s own source, cover sheet and exhibits where available. For FY 2027, search **Budgets** for `26-O-1236` and choose **View budget and exhibits**. The city’s legislation portal does not establish signature, veto or effective date. Check the enacted text before relying on a provision.
- **Council activity** includes numbered ordinance and resolution entries in the next indexed agenda and most recent indexed minutes per body for up to eight council bodies. Each entry links back to its meeting. A mention can recur across meetings. The list shows distinct entries, not a count of bills or final decisions. Only excerpts of the city records are included. Coverage and publication dates depend on the [public index](https://georgiacommons.org/terms).

- [Georgia Commons](https://georgiacommons.org/api) indexes Atlanta council and committee meetings. The page checks up to 40 recent and 40 upcoming meetings with municipal jurisdiction `city:atlanta` and FIPS `1304000`. Read agenda and minutes text in place where available. Source links open the city portal. Compare the original for votes and formatting.

- [Atlanta City Council agenda index](https://citycouncil.atlantaga.gov/standing-committees/meeting-agendas/agenda) supplies dated, separately keyed IQM2 links. An index entry does not prove a meeting took place.
- [Office of Budget and Fiscal Policy](https://www.atlantaga.gov/government/departments/finance/office-of-budget-and-fiscal-policy) supplies the proposed and adopted document links by fiscal year since 2025. It does not supply extracted spending figures to this service.
- [June 12 agenda notice](https://citycouncil.atlantaga.gov/Home/Components/News/News/4562/175) and [June 15 action](https://citycouncil.atlantaga.gov/Home/Components/News/News/4564/) give separate evidence for ordinance 26-O-1236. The [August agenda notice](https://citycouncil.atlantaga.gov/Home/Components/News/News/4634/175) covers the proposed 26-R-3853.
- [Press releases](https://citycouncil.atlantaga.gov/council-divisions/council-communications/press-releases) are city announcements. [Council minutes](https://citycouncil.atlantaga.gov/legislation/city-council-meeting-minutes) are a directory link. The external meeting portal timed out during verification.
- Georgia items come from the authorized session archive. Up to 60 titles referencing Atlanta, MARTA or municipalities are leads for review. The proposed local impact is phrased as a question. The selected Georgia bill can open in Legivo. No municipal text or private records go to the model from this page.

## Operations

The deployed server updates council data without a desktop process, paid model or credential. Opening City pilot calls `/api/civic/atlanta/council` and polls every 15 minutes while visible. Indexes refresh on demand and share a server cache, with each source retaining its last successful response in that process. An incomplete or duplicate ordinance page fails the refresh. A single record request such as `/api/civic/atlanta/council?ordinance=26-O-1236` checks the exact ordinance ID and original portal URL against the returned list. Attachments are external links. These routes share the application's Georgia Commons request limits.

The city website's press releases and stand-alone annual budget books remain separate. Some cloud hosts cannot refresh those sites. When the city pages cannot be read, those links stay dated and the independent council, meeting and budget activity feeds continue. Use **Press releases** for news and **Budgets** for legislative records and exhibits. The budget book links are in a separate expandable section.

The meeting list at `/api/civic/atlanta/meetings` refreshes separately every 15 minutes on demand. Rebuild its dated fallback and the Georgia press fallback with `node server/publicFeeds.js --write`. The reader requests one document for a verified meeting and checks the city, body, date, type and source before returning plain text. When the index is offline, agenda and minutes text can also be unavailable.

The Node route /api/civic/atlanta takes no source URL or credentials. It retrieves fixed official indexes over HTTPS, checks links, bounds response size, coalesces requests for an hour and retains the last verified snapshot on failures. Files in src/data contain public metadata only. A check date refers to the index, not the availability of each PDF. Run node server/atlanta.js to inspect health and add --write to update the checked-in snapshot only when all adapters validate. Review the diff before publishing. The authenticated Atlanta RPC is a read-only invoker over the selected session. The preview suite checks profile restrictions, same-day meetings, cross-session reads, changed pages and unsupported URLs.

Disable VITE_MUNICIPAL_ENABLED at build and runtime to withdraw this pilot. Preserve the database, version records and existing personal tasks. No additional hosted service is required.
