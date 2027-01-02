# Legivo

## Review workflow

Open Legivo directly or use the shell panel from the current page. A link can include `bill`, `version`, `meeting`, `state`, `sessionId`, `intent`, `q` and `from`. A different session requires switching context first. Use one bill per search. Exact version filters accept the archived UUID, LC token or provider document ID. A question with a bill number pins the lookup to that bill. The optional keyword filter narrows the matching passages.

For a public bill summary, enter a single number such as **HB 268** and select **Ask Legivo**. Legivo requests an AI review of passages from the selected Georgia session. It separates the proposal from possible arguments for and against it. The arguments are interpretations. Code references are extracted across the document and include cross-references. Select a page number or Code section to check the text. Open **Options** to choose a specific version or source scope.

**Sources only** skips the model. For a public bill it returns the stated purposes and Code references. Combined and workspace searches keep AI off and return only permitted documents, meeting agendas, notes and transcripts. An explicit AI request in public scope sends the question, work profile and selected public passages to the configured provider. Leave sensitive details out of the question.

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

For an individual public bill, `ga-evidence-3` resolves the registered session and bill identity, then reads the selected version through the existing Georgia connector. No prior indexing step or service key is required. An outage can use a verified, labeled archive copy. A specific version request never falls back to a different version. Live drafts retain the archive bill reference for access checks and the public document ID and URL in the saved text.

The model receives up to 32 short passages for a bill brief. Reading copies normalize whitespace and omit detected margin line numbers. The server maps each selection to its exact reading passage and page. Unsupported entries are dropped individually. If analysis is unavailable, the page labels the fallback and uses stated purposes and conditional arguments for recognized provisions. The model cannot run tools. Check the original text before relying on an interpretation.

| Response | UI recovery |
| --- | --- |
| 400, 405, 413 | Correct the intent, body or filter limits. |
| 401, 403 | Refresh the sign-in or workspace selection. Access changes stop the request. |
| 422 | Discard unsupported output and use authorized source excerpts. |
| 429, 502, 503 | Use source excerpts while the provider is unavailable. |

The app records bounded run metadata for the selected office and owner, including outcome, tool scope, prompt version, model, source count, elapsed milliseconds, tokens and optional cost. A database trigger adds restricted audit events for saves, deletes and run records. The usage summary is client-reported and unsuitable for billing. No prompt, model reasoning, credential or transcript text is included in the run log. An explicitly saved draft includes the reviewed text and source references.

## Verification and rollback

Run `node --test server/legivo.test.js server/legivoBill.test.js staging/knowledge.test.mjs` for local checks of scopes, source identity, provider responses, outages, usage limits and draft revocation. Model fixtures use a simulated provider. Run `node staging/georgiaLive.mjs --regular` to verify the live public HB 268 document and Code links without an OpenAI request.

To recover from a model issue, set `PULSE_AI_ENABLED=false` and restart the Node service. Retain search and source drafting. For a full rollback use the release flag and prior compatible bundle, keeping existing records and access controls. See the [knowledge guide](../phase-3/Guide.md) for worker and database recovery.
