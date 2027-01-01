# Proactive workflows

## Operator overview

The versioned migration `20270101065255_workflow_memory.sql` depends on the Phase 1 workspace model and the Phase 4 research archive. It leaves existing tracking, notifications and email groups in place. It uses the installed Supabase client, TanStack Query, PostgreSQL transactions and optional [Supabase Cron](https://supabase.com/docs/guides/cron). The project already has a transactional database and source tables. A separate queue, scheduler, model call or email SDK would add cost and another authorization boundary. No new package or credential is required. The old email action referenced an unavailable `Core.SendEmail` implementation. Its replacement prepares a private draft for verified recipients.

A signed-in user explicitly enables each rule under Automations. The user controls its local time zone, daily output limit, lead time where applicable, edits, pause, cancellation and manual retry. A suggested rule has no schedule until approved. Version checks reject stale changes. The same user can set independent rules in different offices and sessions.

| Input | Event and identity | Draft and limits |
| --- | --- | --- |
| Personal tracking or selected office tracking | LC history, changed archive status and inserted text editions under state, session, bill and provider ID | One private comparison per observed change. The same normalized LC pair from two feeds is suppressed for the event retention window. Distinct checksums with matching LC, ambiguous dates, repeated provider IDs or unverified OCR require manual comparison. Status changes never imply text changes. |
| User's saved agenda snapshots | Hearing scheduled or agenda updated, keyed by workspace row and update time | Hearing prep within 1–168 hours. A source older than one day or missing its agenda link triggers a warning. Multiple meetings on the same day remain separate. |
| Completed transcript | Meeting completed, keyed by transcript and update time | Up to 15 matching action cues with source timestamps. Verify speakers and requests manually. Team, public and personal visibility are checked separately. |
| Task shared in the office or owned by the user | Task due, keyed by task and update time | A reminder for an open task within the lead window, including the last day of missed deadlines. Completion clears its reminder. |
| User's active email group | Manual, with exact list, content and recipient snapshot | Review-only copy. A list may select tracked bills per session. No selection includes all personally tracked bills in that session. |

The Home feed ranks authorized pending drafts and tasks by urgency, role and approved priorities. It combines a task and reminder, explains the match and links to the original. The Workspace queue shows up to 150 recent source-valid drafts, pending first. Body edits create a new revision. Approval binds the visible subject, body, version and ordered recipients. Recipient addresses must be well formed, distinct, current, owned and active, with at most 250 addresses per draft. The server checks list ownership and contents again under lock. A changed or removed source suppresses the draft. Offices see only tasks explicitly shared with them. Tasks have owner and office-admin controls.

## Approval boundary

External delivery is disabled. Approval only saves a review receipt. A repeated approval of the same version returns its prior result. The review-only outbox cannot dispatch email. The operator-only synthetic test transport `pulse.workflow_mock_delivery` requires an exact approved version, explicit confirmation and synthetic addresses ending in `.invalid`. It checks authorization and the current list again, then stamps one internal receipt. Neither browsers nor service accounts receive execution grants. No user-facing status reports delivery. A live provider would require separate authorization, a tested provider contract, verified sender configuration, recipient policy, replay control and a send-time permission check.

## Running and diagnosing the queue

1. Apply the migrations in order. If pg_cron is already enabled, the migration schedules a tick every five minutes and retention at 04:37 in the scheduler time zone. Otherwise use Check now for individual rules. For installations without cron, the database operator must schedule `select pulse.workflow_expire()` daily. Read and approval queries enforce expiry even before cleanup.
2. Check the Automation history for the last 40 checks and a safe SQL state on failure. Check installed jobs in the Supabase Cron dashboard. The UI detects extension availability. Actual job health must be verified separately.
3. The worker takes up to 20 due rules with row locks and `skip locked`. If the due index is empty it returns immediately. No rule history, ingestion work, remote request or model charge is generated on that path. A five-minute schedule still records up to 288 scheduler runs per day. Retention runs once a day. Source event capture short-circuits when there is no active bill rule.
4. Each rule checks confirmed identity, membership, quarantine, entitlement and active session. Access removal pauses active rules and dismisses pending work for the removed member. Approval and viewing recheck authorization. Output is limited to 1–50 drafts per rule per local day, resetting at local midnight. A manual request after six checks in a minute is throttled.
5. A failed draft batch rolls back. Automatic retries are due after five and ten minutes. After the third failure the rule has no next run. Resolve the source issue, then use Retry check. Existing drafts and approvals remain deduplicated. Pause a single noisy rule or disable the named worker job in Supabase Cron for an operational rollback. Leave retention active. Resume with the same rule to avoid rebuilding its history.
6. For capacity reviews, monitor the age of overdue active rules, failed checks and elapsed times. Inspect cron run history separately. [Supabase Cron guidance](https://supabase.com/docs/guides/cron) recommends up to eight concurrent jobs and a maximum of ten minutes per job. This installation adds two staggered SQL schedules. Hosted capacity and retention need monitoring as usage grows.

Run these diagnostic queries as a database operator. They do not expose private draft content.

```sql
select count(*) as pending, min(next_at) as oldest
from pulse.wf_rules where status='active' and next_at <= now();

select outcome, count(*) as checks, sum(produced) as drafts,
       percentile_cont(.95) within group (order by elapsed_ms) as p95_ms
from pulse.wf_runs where occurred_at > now() - interval '24 hours'
group by outcome;

select jobname, schedule, active from cron.job
where jobname in ('legispulse-workflow-tick','legispulse-workflow-retention');
```

Run history expires in 30 days and source events, drafts and associated approval receipts expire in 90 days. A database audit event stores the action and record identifier without private content. It follows the project's existing audit retention policy.

## Verification

Use `node --test staging/workflows.test.mjs` for isolated PostgreSQL tests with synthetic identities and no sends. The suite covers scoped sessions and roles, rejected browser privileges, shared task controls, duplicate comparisons, uncertain source editions, stale agendas, switching between two offices, revoked access, approval replay, synthetic receipts, retention, budget limits, failed transactions, recovery and idle worker behavior. PGlite exercises database functions directly. It does not simulate a hosted scheduler clock or external mail delivery.
