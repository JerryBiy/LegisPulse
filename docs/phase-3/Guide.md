# Georgia knowledge and versions

## Public sources

The canonical item key is the Georgia jurisdiction, internal session ID and normalized bill number in `legislative_bill_cache`. Existing archive, LC alert, calendar and agenda flows remain available. The additive migration `20270101065254_legivo_knowledge.sql` uses foreign keys to the existing archive and selected sessions. Each version has a stable UUID, provider document ID, extraction method, normalized text checksum, source URL, optional document date, raw and normalized LC token and page or section anchors. Application users cannot insert, change or delete archive versions. The trusted publisher has insert and read access to the new snapshot and job tables.

Use Node with the project's locked dependencies. The workers reuse Supabase JS for database access, the Georgia General Assembly client and LC parser, PDF.js for embedded text and parse5 for inert HTML extraction. These libraries already support the required formats. No external vector store, public upload bucket or browser-held worker credential is needed.

### Georgia detail and version worker

Run the worker from a trusted environment after importing the Georgia master list. Configure server-only `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `PULSE_SESSION_ID` and `PULSE_ARCHIVE_ENABLED=true`. Keep `PULSE_OFFLINE` unset for live reads. Use only records you have permission to retain. No external bill-data key is needed.

`server/georgiaDetail.js` matches the state session, library, bill number, official legislation ID and document ID before constructing a Georgia PDF URL. Existing database references stay stable. Internal session 2167 maps to regular Georgia session 1033. Internal session 2268 maps to special Georgia session 1034, where HB 1 is listed as HB 1EX. The adapter excludes local advertisements and unrelated amendments.

[Georgia Commons](https://georgiacommons.org/api) provides publication dates and a secondary public index. If an official PDF is unavailable, the adapter can request the exact version's plain text through a verified document ID such as [HB 638 version 235321](https://api.georgiacommons.org/api/documents/bill:2025-2026/hb638@235321/text). The response identifies the source used. Unverified dates stay blank. Generated summaries are excluded. A conflicting official bill identity stops retrieval.

```sh
node server/legivoIngest.js HB638 HB1
```

The command takes up to 50 bills per invocation. It validates the bill ID, session, state and number before requesting linked documents. Requests are sequential with a minimum 350 ms delay, 25 second timeout, bounded retries and a maximum of 32 document downloads per bill per run. It never follows URLs supplied by a document. Unique provider ID and content digest combinations prevent duplicate snapshots. A retry skips existing provider IDs and resumes incomplete work. To reprocess existing IDs, set `PULSE_REINDEX=true` for a targeted run. Changed text under the same ID remains in history and triggers review. If the archive item itself cannot be resolved, the CLI returns an unavailable result without creating an orphan.

A second connector supports reviewed, direct Georgia PDF sources. It accepts an approved regular session crosswalk and expected identifiers from a reviewed source manifest. It only reads the Georgia General Assembly document host, checks the PDF identity and creation date, then verifies year, bill number, chamber and LC on the first page. The example command writes a new local JSON file. It does not publish anything.

```sh
node server/legivoGeorgia.js ../ga-versions.json
```

The example contains two distinct LC drafts for [HB 638](https://www.legis.ga.gov/legislation/70829). The [revision directory](https://api.georgiacommons.org/api/documents/bill:2025-2026/hb638) identifies the [introduced draft](https://www.legis.ga.gov/api/legislation/document/20252026/233987) and [committee substitute](https://www.legis.ga.gov/api/legislation/document/20252026/235321). Both nine-page PDFs passed local extraction. The revision date and PDF creation date can differ. Keep these fields separate. This pair covers only part of the history. Review any additional sources against the approved session and upstream listing before inserting with the same version uniqueness keys.

## Search and permissions

The Knowledge library reports selected-session counts, stale or undated archives, review flags, duplicate groups and recent failed imports. Refresh queries the database. Recover by rerunning the worker for the listed bills. Unsupported binary content, unreadable PDFs and unverified OCR need manual review. The worker stores extracted text and page offsets, with a 400,000 character ceiling. Unrecognized chamber labels remain unknown.

| Authenticated interface | Contract |
| --- | --- |
| `pulse_research` | Exact optional bill, UUID or LC version, meeting ID and up to 180 keyword characters. Choose official, workspace or combined scope. At most 24 excerpts with source references, dates, identity and anchors. |
| `pulse_version_changes` | Array of bill numbers. Finds the latest distinct text pair in the active session. Identical checksums are skipped. Ambiguous dates, OCR signals and conflicting provider IDs require review. |
| `pulse_research_health` | Counts, freshness, review signals and eight recent unresolved imports. |
| `research_documents` | Paste plain text or import UTF-8 text or Markdown, up to 80,000 characters. Optional exact bill link. Personal text stays private. Team uploads require confirmation and upload rights. Delete as owner or authorized manager. |

All lookups use the requesting user's row permissions. Full-text search combines PostgreSQL English keyword indexes and structured identifiers. Search has no embedding dependency. Calendar records and agenda snapshots remain keyed by meeting identity. A personal agenda match is independent of a committee name or meeting date. Transcript timestamps and speaker labels come from existing authorized records. Private records remain distinct from official snapshots. Removing a source or revoking access blocks dependent draft reads. The active view rechecks displayed evidence on focus and every 15 seconds.

Coverage is limited to registered Georgia sessions and material actually present in the archive. Other states, a universal fiscal-note feed, external semantic search and automated OCR correction are outside this connector. The snapshot interface accepts fiscal material only through a separately reviewed adapter. The archive's legacy ID column holds stable application keys. Only the confirmed state ID can produce a Georgia source URL. Different extracts can include changed headers or line numbers, so a text change requires human interpretation.

## Verify and recover

Run `node --test server/georgiaDetail.test.js server/legivo.test.js staging/knowledge.test.mjs` for synthetic source, extraction, deduplication, resume, access revocation, date ambiguity and session tests. The browser preview seeds synthetic HB10 versions in session 9001. Real imports use no synthetic seed.

For rollback, stop the worker, disable the new views through the application release flag and return to the previous compatible frontend. Leave existing source tables, audit and drafts intact. Remove additive database objects only through a reviewed follow-up migration after backing up data and checking downstream workflow dependencies.
