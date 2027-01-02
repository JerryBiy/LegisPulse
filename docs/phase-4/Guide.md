# Legivo

## Review workflow

**Automatic meeting notes** appear in Meeting Intelligence and in Legivo's Meeting notes tab. Open a recording for timestamped discussion, decisions, follow-ups and bill mentions. The scheduled path uses public transcripts, captions and an optional local speech worker. It makes no OpenAI requests. See the [collector and speech helper guide](../../worker/local-speech/README.md) for coverage, cost controls and troubleshooting.

Choose one of three tasks on the Legivo page or in the side panel. Changing tasks clears the last result. Switching between the two bill tasks keeps the bill number. If you have edited a draft, you can keep it open instead.

- **Bill summary** — Enter a bill number such as **HB 268** and select **Summarize bill**. Read the proposed changes, possible arguments for and against, and the Georgia Code sections cited anywhere in the text. Some references are cross-references. Open a page link to check the wording. A topic without a bill number finds matching records first.
- **Committee brief** — Enter one bill and select **Prepare brief**. The result separates key provisions from implementation issues and suggested questions for witnesses. These questions are preparation for a hearing and do not document any testimony.
- **Meeting notes** — Select **Public recordings**, search by committee or date and choose one recording. **Get notes** uses no AI credits. It groups verbatim excerpts under discussion, decisions and follow-ups and links to the recording. Expand **Full transcript** to search all passages. **Use AI** optionally summarizes selected passages or addresses a question. Check the recording for recognition errors, context and omissions. A missing decision in the excerpts does not establish that no vote occurred.

Georgia Commons provides [public transcripts](https://georgiacommons.org/state/legislative/meetings) through its [read-only API](https://georgiacommons.org/api). Coverage varies. The service checks the selected session and recording ID, reads all transcript pages and uses the transcript timestamps. It does not reuse a publisher-generated summary. No new credential is needed. For a meeting without a transcript, **Capture audio** opens Meeting Intelligence. Attended tab capture is optional and can incur OpenAI charges. **Saved recordings** uses existing authorized transcripts and extracts notes in the browser with AI off. Use **Download notes** for a text copy. Private saves require a matching archive record. Public recordings are linked to the calendar only when the agenda and start time uniquely match.

Use **Options** to choose a bill version or search scope. Exact versions accept an archived UUID, LC token or provider document ID. **Sources only** skips AI. Workspace and combined searches keep AI off. Public AI requests send the question, work profile and selected public passages to the configured provider. Leave sensitive details out. Existing links for other specialist views still work, including version comparisons from Knowledge.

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

The `buildLegivoHandler` factory accepts an alternative `complete` implementation. The adapter receives validated sources, intent, question and profile, returning a structured response, model label, token count and optional cost. The default uses one call, up to eight sources, 30 KB request body, 1,800 output tokens and a 25 second timeout. Throttling is six requests per authenticated identity per minute per process. Use provider-level budgets and centrally enforced limits before scaling to multiple instances.

For an individual public bill, `ga-evidence-5` resolves the registered session and bill identity, then reads the selected version through the existing Georgia connector. No prior indexing step or service key is required. An outage can use a verified, labeled archive copy. A specific version request never falls back to a different version. Live drafts retain the archive bill reference for access checks and the public document ID and URL in the saved text.

Home and Bills look up public phrases through Georgia’s official search for the selected session. In Legivo select **Search bill text**. Knowledge also searches Georgia on public keyword submissions without source filters. Saved version counts refer only to the local archive. Georgia can match prior versions or amendments. Use **Check passage** to verify the selected document and page. Amendment text stays separate from the bill used for summaries. Private workspace searches stay within the workspace.

Date questions rank provisions across the whole reading copy. Dates must match the specific passage used as evidence. If the model omits a relevant deadline, the server can show the dated text directly. The number of pages with selected excerpts measures what reached the model. A missing result cannot establish that a document lacks a particular provision.

The task defines the allowed output labels, provider instructions, validation rules, display headings and saved copy. The model receives up to 32 short passages for a bill and up to 30 for a meeting. An optional answer to a specific question precedes the task sections. The server supplies page or time references. Reading copies normalize whitespace and omit detected margin line numbers. The server maps each selection to its exact reading passage and page. Unsupported entries are dropped individually. If analysis is unavailable, the page labels the fallback and uses stated purposes and conditional arguments for recognized provisions. The model cannot run tools. Check the original text before relying on an interpretation.

| Response | UI recovery |
| --- | --- |
| 400, 405, 413 | Correct the intent, body or filter limits. |
| 401, 403 | Refresh the sign-in or workspace selection. Access changes stop the request. |
| 422 | Discard unsupported output and use authorized source excerpts. |
| 429, 502, 503 | Use source excerpts while the provider is unavailable. |

The app records bounded run metadata for the selected office and owner, including outcome, tool scope, prompt version, model, source count, elapsed milliseconds, tokens and optional cost. A database trigger adds restricted audit events for saves, deletes and run records. The usage summary is client-reported and unsuitable for billing. No prompt, model reasoning, credential or transcript text is included in the run log. An explicitly saved draft includes the reviewed text and source references.

## Verification and rollback

Run `node --test server/legivo.test.js server/legivoBill.test.js server/legivoMeetings.test.js staging/knowledge.test.mjs` for local checks of scopes, source identity, provider responses, outages, usage limits and draft revocation. Model fixtures use a simulated provider. Run `node staging/georgiaLive.mjs --regular` to verify the live public HB 268 document and Code links without an OpenAI request.

To recover from a model issue, set `PULSE_AI_ENABLED=false` and restart the Node service. Retain search and source drafting. For a full rollback use the release flag and prior compatible bundle, keeping existing records and access controls. See the [knowledge guide](../phase-3/Guide.md) for worker and database recovery.
