# Georgia document classification evaluation

## Decision

Retain the existing Georgia identifier rules. Keep ML deployment disabled. The current labels are derived from the same identifiers, so high agreement does not demonstrate independent accuracy. A learner has no demonstrated advantage here. No model, external training request, private corpus, forecasting endpoint or inference expense was introduced.

## Data card

The 2027-01-01 read of the public GA archive contains 45,544 identifiers from 14 populated sessions. The empty 2027–28 session has no labels. The evaluation distinguishes bills (HB or SB) from resolutions (HR or SR), guarding against the wrong folder and retrieval context. A malformed prefix or suffix goes to review in the evaluation instead of a confident class. State is fixed to Georgia. Do not extrapolate to other legislatures or city ordinances.

| Time split | Rows | Unrecognized | Disagreement with stored type |
|---|---:|---:|---:|
| Development through 2022 | 35,098 | 0 | 0 |
| Validation 2023–24 | 4,790 | 0 | 0 |
| Later holdout 2025–26 | 5,656 | 0 | 0 |

Only the public bill number, jurisdiction, session, year, special-session flag and stored category enter this read-only audit. No full texts, individuals, office records or feedback enter the dataset. The saved snapshot contains counts and non-security fingerprints of the ordered identifier/type pairs. Training rights and independent gold labels have not been established. No training set is approved. The data is limited to archived metadata, especially for short special sessions.

## Evaluation and operations

Run baseline.sql with read access. Compare the aggregate results with ga-snapshot.json and run node --test staging/classification.test.mjs. The rule version is GA-prefix-v1, aligned with determineBillType for valid IDs. Observed coverage is 100% with no stored-label disagreements in any partition. Independent precision, recall or calibration cannot be estimated from circular labels. The rule has no model service, probabilistic output or extra network call.

Recheck every archive import for any unrecognized identifier, label disagreement, missing time partition, change in coverage or unexpected fingerprint change. Route exceptions to manual inspection of official source records and retain the current implementation. Tests deliberately introduce drift, mixed jurisdictions and repeated partitions. Keep manual corrections separate from this baseline.

Only reconsider a learner after rights review, curator-approved independent time-split labels, a cost and latency budget, and a meaningful improvement over the rules without a loss of recall for either class. An owner must approve an offline comparison, model registry entry, restricted rollout and tested rollback to these rules. A candidate may never change authorization or official status. No candidate qualified for rollout.
