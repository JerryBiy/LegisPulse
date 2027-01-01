# Legivo

## Review workflow

Open Legivo directly or use the shell panel from the current page. A link can include `bill`, `version`, `meeting`, `state`, `sessionId`, `intent`, `q` and `from`. A different session requires switching context first. Use one bill per search. Exact version filters accept the archived UUID, LC token or provider document ID. A question with a bill number pins the lookup to that bill. The optional keyword filter narrows the matching passages.

Start with **Prepare source draft** for a deterministic review. Select combined or workspace scope to retrieve permitted documents, meeting agendas, notes and transcripts. Public material has its own scope. Only a deliberate AI request in public scope sends the question, work profile and selected public source fields to a model. Do not put sensitive material in the question. Approved priority preferences can reorder source extracts locally. They never grant access or enter the model prompt.

The research, briefing, policy memo, meeting, fiscal, version review, claim verification, status watch and follow-up tools use a shared evidence contract. They select task-specific passages, highlight gaps and suggest review questions. Source drafts quote available material. Version review measures differences in the matching excerpts and links back to the full originals. Use tracked-bill comparison for full document differences. An unconfirmed speaker remains unconfirmed. Missing fiscal notes, incomplete agenda coverage and unavailable cross-state data are explicit.

Edit a draft and save privately in the current workspace. A team save requires collaboration rights. Revision numbers protect concurrent edits. Open a previous revision to create a new one or delete the series after confirmation. Only the owner with live access to every reference can reopen a saved draft. Loss of access can make prior drafts unavailable. The editor has no sending or publishing operation. Feedback is sent to the consent-aware workflow API only after clicking a feedback button.

## Authenticated service

The Node route `POST /api/legivo` accepts a signed bearer session and a maximum 12 KB body. The application sends the selected context, intent, question, explicit `allowPublicAI` flag and public search filters. It rejects unrecognized operations and client-supplied evidence. It verifies the Supabase user and active context, retrieves through the invoker's RLS policies and checks returned scope, source type and session before any model request. A worker service key is never used in this route.

The default completion adapter uses the existing OpenAI-compatible provider settings. Enable through server configuration only.

| Setting | Meaning |
| --- | --- |
| `PULSE_AI_ENABLED=true`, `OPENAI_API_KEY` | Enable optional public analysis. Disabling AI preserves source drafts. |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` | Authentication and user-scoped RPC. Matching public build settings are supported. |
| `OPENAI_MODEL`, `OPENAI_BASE_URL` | Render defaults to `gpt-6-luna` at the OpenAI Chat Completions endpoint. Only use a trusted HTTPS API base. Redirects are prohibited. |
| `OPENAI_TRANSCRIBE_MODEL` | Browser tab dictation through the Render server uses `gpt-transcribe` by default. The separate Supabase meeting worker has its own settings. |
| `PULSE_AI_INPUT_USD_PER_MILLION`, `PULSE_AI_OUTPUT_USD_PER_MILLION` | Operator-provided token rates for estimates. Without rates the estimated price is unknown. |
| `PULSE_AI_MAX_REQUEST_USD` | Optional per-request ceiling. A configured ceiling requires both rates. The preflight uses a conservative input byte estimate and the maximum completion size. |
| `PULSE_OFFLINE=true` | Blocks live model and connector requests. |

The `buildLegivoHandler` factory accepts an alternative `complete` implementation. The adapter receives validated sources, intent, question and profile, returning a structured response, model label, token count and optional cost. The default uses one call, up to eight excerpts, 30 KB request body, 1,800 output tokens and a 25 second timeout. Throttling is six requests per authenticated identity per minute per process. Use provider-level budgets and centrally enforced limits before scaling to multiple instances.

In `ga-evidence-2`, the default model selects numbered passages from the retrieved records. The server maps each selection to the source index and copies the exact quotation, preserving PDF line breaks and printed line numbers. Older compatible providers can still return a quotation for exact matching. The response accepts one to seven entries with a source index, exact quote, label and interpretation. Unknown fields, proposed tool calls, unsupported numeric claims, invalid source IDs, invented passages and suspect links fail validation. The model cannot run tools. Verification establishes quote membership and selected consistency checks. Check the original publisher's text before relying on an interpretation.

| Response | UI recovery |
| --- | --- |
| 400, 405, 413 | Correct the intent, body or filter limits. |
| 401, 403 | Refresh the sign-in or workspace selection. Access changes stop the request. |
| 422 | Discard unsupported output and use authorized source excerpts. |
| 429, 502, 503 | Use source excerpts while the provider is unavailable. |

The app records bounded run metadata for the selected office and owner, including outcome, tool scope, prompt version, model, source count, elapsed milliseconds, tokens and optional cost. A database trigger adds restricted audit events for saves, deletes and run records. The usage summary is client-reported and unsuitable for billing. No prompt, model reasoning, credential or transcript text is included in the run log. An explicitly saved draft includes the reviewed text and source references.

## Verification and rollback

Run `node --test server/legivo.test.js staging/knowledge.test.mjs`. The fixtures exercise citation and numeric rejection, provider failure, injection, scope and session checks, rate and cost caps, private source isolation and draft revocation. They compare extract-only behavior with an injected deterministic provider. For the synthetic HB10 meeting fixture, the extract identifies the proposed amendment at 45 seconds and marks the speaker unknown. The provider fixture records 13 synthetic tokens and checks the rate formula. These examples do not measure a commercial model's quality, live latency or actual charges. Production estimates and latency are shown only when available for a run.

To recover from a model issue, set `PULSE_AI_ENABLED=false` and restart the Node service. Retain search and source drafting. For a full rollback use the release flag and prior compatible bundle, keeping existing records and access controls. See the [knowledge guide](../phase-3/Guide.md) for worker and database recovery.
