# Automatic Georgia meeting notes

Open **Meeting Intelligence** or **Legivo → Meeting notes**. The **Automatic meeting notes** panel lists recordings for the selected Georgia session. New notes appear without a prompt. A live item can be incomplete. Playback times come from the source or from the audio processed so far. Check the linked video before relying on names, numbers, votes or assignments.

## How the pipeline works

1. The Supabase job `legivo-public-meetings` runs every three minutes. It requests a scan on weekdays from 6 a.m. through 10:59 p.m. Eastern, during a detected live broadcast, or every fifteen minutes at other times. There is no Render keepalive or open browser dependency.
2. The collector rotates through eight Georgia calendar rooms per scan and rechecks their most recent video IDs, including pending events. It adds new Vimeo showcases found in the public Georgia calendar cache. Only public videos from the two legislature accounts qualify. Each recording part has its own ID. Exact video IDs allow a [Georgia Commons transcript](https://georgiacommons.org/state/legislative/meetings) to replace temporary notes. A scan also checks their [public API](https://georgiacommons.org/api) every third cycle.
3. When a Vimeo player exposes English WebVTT captions, the collector groups cues and extracts discussion, explicit decisions, next steps and bill mentions. The notes are quotations with playback links. The automated path makes no paid completion or speech requests. Manual AI analysis and manual tab capture are separate paid options.
4. Render can process a missing public transcript using [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) and the [small English Zipformer model](https://huggingface.co/csukuangfj/sherpa-onnx-zipformer-small-en-2023-06-26/tree/e8add5377a6cb7b629b5a0e08d6afe7a73442814), both Apache-2.0. The worker accepts only the collector’s public Georgia video IDs. It reads unencrypted audio through the approved Vimeo hosts, processes one window at a time and returns timestamped text and a continuation position. The process uses no device credentials, private recordings, browser session or transcription API.
5. There are limits. Discovery considers the previous 21 days and the current public room listings. The speech queue considers the most recent 14 days. A short live stream can end between scans. New rooms, delayed publication, changing player formats, unavailable captions, missing dates, unavailable sessions, encrypted video or limited cloud capacity may delay or prevent notes. Live times can be relative to capture start on sliding playlists. Cloud processing does not require a personal computer. A busy free instance can delay recognition until after a broadcast. The small English model may miss proper names, numbers, accents and speech at passage boundaries.

## Hosted speech build and checks

Run `python3 worker/local-speech/install_cloud.py` during deployment on Linux x86-64 with CPython 3.11–3.15 and FFmpeg. It installs only pinned wheels and verifies model and test files against their SHA-256 hashes. Keep the ignored `worker/local-speech/data/cloud` directory in the built runtime. No keys or access tokens are needed for model downloads.

Run `python3 -B -S worker/local-speech/cloud.py --check` to exercise FFmpeg and transcription using the verified public English sample. A successful JSON result includes peak process memory in MiB, CPU time and elapsed time. Run `python3 -B -S worker/local-speech/test_cloud.py` for the contract tests. The model check is skipped without the built runtime and FFmpeg.

The server should start at most one worker at a time with a stripped environment. Send one JSON object on stdin containing `video_id`, `status` and `position`. The worker returns either `{"wait":true}` or `turns`, `position`, `complete`, `restart` and media `bytes`. Persist progress only after accepting the corresponding text. A silent window can advance progress without yielding words. An error, missing video or empty recording provides no evidence for notes.

## Controls

- Supabase owns the scheduler. Inspect `cron.job_run_details` and the non-secret control fields below. One-time scheduler tickets expire in two minutes. Each claim is atomic. A stale run becomes eligible for retry after three minutes.
- Legacy Windows installations may show **LegisPulse Public Meeting Speech** in Task Scheduler. Leave that helper disabled for a hosted deployment. This is a limited, interactive user task every three minutes, on AC power only. It does not wake the computer. Disable it to stop CPU transcription. Cloud scans continue. The task uses two inference threads, targets 36 MiB of audio per pass and 512 MiB per UTC day, checked between segments. HTTP and playlist overhead and the last segment can increase network totals. The task's working directory contains `status.json` and the protected enrollment file. Do not commit that directory.
- To revoke a device, clear `device_hash` in the control row. To stop scheduled collection, set `enabled=false`. To cancel the schedule, run `select cron.unschedule('legivo-public-meetings');`. The website can still show existing notes. User captures, team notes and public broadcasts use separate tables.
- Every 48 scans, cached text for completed recordings older than 60 days or beyond roughly 24 MB is discarded, preserving notes and links. Untranscribed pending rows expire after 30 days. Check Supabase usage periodically. Hosting quotas still apply.

```sql
select enabled, cycle, started_at, finished_at, report - 'heads' as counts, device_seen
from public.legivo_sweep_control where id=1;
select session_id, status, origin, count(*) from public.ga_meeting_briefs
group by session_id, status, origin;
```

## Installation on a new project

Apply the repository migrations including `20270102065239_automated_meeting_notes.sql`. Deploy the four files in `supabase/functions/meeting-sweep` together, including the shared notes module. The Edge Function authenticates a single-use database ticket or a separate device credential in its handler. Gateway JWT verification is off only for this function. No privileged credentials belong in the frontend or on the helper PC.

Use Supabase Cron and pg_net. Keep the internal `net` schema out of the Data API. Older pg_net versions give broad SQL role access to their transient queues. Only a short-lived, single-use job ticket passes through this queue. Never put a service key or device key in the cron command. Substitute the project's public reference in `supabase/activate_meeting_sweep.sql` and execute that script as the database owner.

### Legacy Windows setup for an explicitly selected device deployment

For a hosted deployment, skip this section. On Windows use Python 3.12 and an isolated virtual environment with `requirements.txt`. Put the four files named in `CHECKSUMS` from [the pinned model](https://huggingface.co/Systran/faster-whisper-tiny.en/tree/0d3d19a32d3338f10357c0889762bd8d64bbdeba) in the device data directory's `model` subdirectory. The helper verifies them locally. Run `python -I worker.py --data DATA_DIRECTORY --enroll PROJECT_REF` once as the intended Windows user. Store only the returned fingerprint in the control row's `device_hash`. The credential remains protected by Windows DPAPI. Set the task action to that environment's `pythonw.exe` with arguments `-I "PATH_TO_WORKER/worker.py" --data "DATA_DIRECTORY"`, using absolute paths. Run a single instance with a four-minute limit, under the enrolling user, without elevated privileges. The installed copy of the helper needs to be updated separately when its code changes.

## Verification

Run `node --test staging/meetingAutomation.test.mjs`, `python worker/local-speech/test_worker.py` and the existing browser checks. The simulations cover live-to-replay transitions, duplicate delivery, failed submissions, permissions, publication provenance and timeline replacement. For an installation using the legacy Windows helper, a zero exit code and an advancing `device_seen` timestamp show that the device can reach the queue. They do not establish that any particular live broadcast is accessible.
