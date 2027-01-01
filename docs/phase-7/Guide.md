# Atlanta municipal pilot

Open City pilot with the Georgia session selected. Atlanta is the only supported municipality. All five views are prioritization options for an existing signed-in user. They do not create titles, office membership or elevated rights.

| View | Starting evidence | Review action |
|---|---|---|
| Mayor | Council action on the FY 2027 budget | Compare with a state bill and prepare an executive task |
| City Council | Committee and council agenda links | Compare two records and prepare meeting questions |
| Analyst | Proposed and adopted budget books | Verify assumptions against a Georgia source and prepare a fiscal brief |
| Government affairs | Council announcements | Choose an authorized office and create a private follow-up for that workspace |
| Agency | Selected resolution | Verify responsibilities before scheduling implementation work |

The signed-in workspace and session remain visible. Private tasks use the existing workflow service. Each office used for client work must have its own memberships. This pilot has no nested client tenancy, confidential city-record import, cross-state comparison, verified grants, ordinance text redlines, new regulatory feed, or automated deadline interpretation. Wider rollout needs pilot-user validation and permissioned data sources.

## Source register

- [Atlanta City Council agenda index](https://citycouncil.atlantaga.gov/standing-committees/meeting-agendas/agenda) supplies dated, separately keyed IQM2 links. An index entry does not prove a meeting took place.
- [Office of Budget and Fiscal Policy](https://www.atlantaga.gov/government/departments/finance/office-of-budget-and-fiscal-policy) supplies the proposed and adopted document links by fiscal year since 2025. It does not supply extracted spending figures to this service.
- [June 12 agenda notice](https://citycouncil.atlantaga.gov/Home/Components/News/News/4562/175) and [June 15 action](https://citycouncil.atlantaga.gov/Home/Components/News/News/4564/) give separate evidence for ordinance 26-O-1236. The [August agenda notice](https://citycouncil.atlantaga.gov/Home/Components/News/News/4634/175) covers the proposed 26-R-3853.
- [Press releases](https://citycouncil.atlantaga.gov/council-divisions/council-communications/press-releases) are city announcements. [Council minutes](https://citycouncil.atlantaga.gov/legislation/city-council-meeting-minutes) are a directory link. The external meeting portal timed out during verification.
- Georgia items come from the authorized session archive. Up to 60 titles referencing Atlanta, MARTA or municipalities are leads for review. The proposed local impact is phrased as a question. The selected Georgia bill can open in Legivo. No municipal text or private records go to the model from this page.

## Operations

The Node route /api/civic/atlanta takes no source URL or credentials. It retrieves fixed official indexes over HTTPS, checks links, bounds response size, coalesces requests for an hour and retains the last verified snapshot on failures. Files in src/data contain public metadata only. A check date refers to the index, not the availability of each PDF. Run node server/atlanta.js to inspect health and add --write to update the checked-in snapshot only when all adapters validate. Review the diff before publishing. The authenticated Atlanta RPC is a read-only invoker over the selected session. The preview suite checks profile restrictions, same-day meetings, cross-session reads, changed pages and unsupported URLs.

Disable VITE_MUNICIPAL_ENABLED at build and runtime to withdraw this pilot. Preserve the database, version records and existing personal tasks. No additional hosted service is required.
