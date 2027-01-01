# Preferences, signals and release checks

## Consent and visibility

| Scope | Source and permitted use | Controls |
| --- | --- | --- |
| Personal | Preferences a person enters in a selected workspace and legislative session. Priority phrases influence ordering. Formats and templates guide drafting. | Only that person can inspect, edit, disable, reject, approve or delete them. |
| Organization | Explicit entries created by an office owner or administrator. Members see approved entries for their office and session. | Administrators may correct, reject, disable or remove entries. An individual's personalization switch overrides use of shared preferences for that individual. |
| Platform evaluation | Authored synthetic examples and monthly signal counts from consenting accounts. | No sharing by default. Aggregates require five distinct currently authorized, consenting accounts per group. Only an operator can query the counts. |

The database records owner, scope, type, purpose, entered origin, creation time, latest change, version, review state and expiry. No confidence score is assigned to a user preference. Preferences do not establish government facts or expand access. Members must explicitly select office visibility to share an entry and only authorized administrators can complete that action. There is no automatic promotion of personal content. Role selection changes ordering within authorized data.

Open Preferences to manage these entries and toggle personalization or metric sharing. Preferences expire after the chosen number of days, from 1 through 365. Disabling personalization returns no active preferences, stops new feedback collection and clears unapproved suggestions. Existing rules continue until paused or cancelled. Core retrieval and tasks remain usable. Deleting an entry removes it from subsequent authorized requests. Preference reads go directly to the scoped tables with expiry and review conditions. There is no separate vector index, background copy, prompt cache or queued preference payload. Writes invalidate the active query, other open tabs refresh on focus or after about 30 seconds, and switching account or office replaces the query client. Existing artifacts deliberately saved by their authors retain their own lifecycle.

Legivo feedback, corrections, draft edits, review outcomes, task completions and rule decisions are recorded in a private signal log when personalization is enabled. Comments are limited to 2,000 characters. The interface shows the last 50 entries. Forget one or clear all, including older signals, for this workspace and session. Both actions invalidate suggestions. Active rules remain separately manageable. Feedback expires after one year. After three distinct related positive actions of the same kind in 30 days, the system may propose a rule in Automations. Its source, preview, lead window where applicable, budget and time zone can be reviewed before activation. A rejected suggestion stays rejected. Duplicate actions on the same record do not count as separate examples.

## Evaluation report

Run `node --test server/workflows.test.js staging/workflows.test.mjs` and the full project test suite before a release. To print the current evaluation report from the project root, run the following command.

```sh
node -e "import('./server/workflowsEvaluation.js').then(({evaluate})=>console.log(evaluate()))"
```

The authored `ga-attention-1` benchmark has 13 synthetic scenarios. It contains no uploaded files, user text, communications or tenant IDs. It checks top-result relevance, retention of original titles and evidence, exact links back to sources, exclusion of closed records, completeness, deduplication and deadline precedence. This small set exercises known edge cases. It cannot estimate real-world accuracy. PostgreSQL integration tests independently check access, revocation and cross-office boundaries.

| Measure | Baseline priority-v1 | Candidate priority-v2 |
| --- | --- | --- |
| Expected first result | 12 / 13 | 13 / 13 |
| Original titles and explanation | 13 / 13 | 13 / 13 |
| Exact source destinations and evidence | 13 / 13 | 13 / 13 |
| Only eligible records | 13 / 13 | 13 / 13 |
| Complete, deduplicated set | 13 / 13 | 13 / 13 |
| Deadline ordering | 13 / 13 | 13 / 13 |

The candidate increases the weight of an explicitly requested priority when a role match would otherwise win a tie. A deliberately reversed ranking, a foreign item and a fabricated title and URL all fail the regression suite. Any metric regression fails the gate. The minimum score is 90% for first result relevance and 100% for all other checks. Human review is still required. The tests also verify default, staged, rollback and unknown flag behavior.

## Review and rollback

1. Review the fixture change, relevance targets, citations, scope and failure modes with an authorized reviewer. Keep any proposed ranking, prompt or routing changes versioned in code review. Run that feature's tests together with the database and ranking regressions. An updated benchmark must carry a new version. No user feedback modifies production code or authorizes a model.
2. The shipped ranker is `priority-v1`. Only after review, set the build variables `VITE_PULSE_RANKING_APPROVAL=ga-attention-1/priority-v2` and `VITE_PULSE_RANKING=canary-v2` in an isolated build. These non-secret values record a rollout choice. They confer no data permissions. The sample uses the last byte of the account UUID, 13 of 256 values. No identifier is exported.
3. Check controlled examples and staff feedback, task completion and corrections, recommendation responses, source links and run latency against the previous build. The workflow worker uses no paid model calls. The aggregate view below groups only consented outcomes. It excludes comments, account identifiers, record keys and prompts. Small groups return no data. Suppressed samples are an absence of evidence. Use approved manual quality review for those cases.
4. With a satisfactory review, `VITE_PULSE_RANKING=priority-v2` enables the reviewed version in that build. Remove either variable and rebuild to return to the prior ordering. Unrecognized values also revert. The candidate remains disabled in this repository by default. No model training, policy change or release occurs automatically.

```sql
select period, signal, samples
from pulse.workflow_metrics()
order by period desc, signal;
```

Task completions use the `completed` signal. Compare `corrected` against explicit feedback totals and `enabled` against `enabled` plus `rejected` for observed decision rates. Do not infer absolute completion rates without a denominator. The Phase 5 guide covers worker latency, failures and operational rollback. These aggregate checks do not reconstruct subject matter, distinguish individual offices or attribute causality to a canary.
