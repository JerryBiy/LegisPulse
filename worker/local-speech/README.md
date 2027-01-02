# Automatic Georgia meeting notes

Open **Meeting Intelligence** or **Legivo → Meeting notes**. The **Automatic meeting notes** panel lists recordings for the selected Georgia session. New notes appear without a prompt. A live item can be incomplete. Playback times come from the source or from the audio processed so far. Check the linked video before relying on names, numbers, votes or assignments.

## How the pipeline works

1. The Supabase job `legivo-public-meetings` runs every three minutes. It requests a scan on weekdays from 6 a.m. through 10:59 p.m. Eastern, during a detected live broadcast, or every fifteen minutes at other times. There is no Render keepalive or open browser dependency.
2. The collector rotates through eight Georgia calendar rooms per scan and rechecks their most recent video IDs, including pending events. It adds new Vimeo showcases found in the public Georgia calendar cache. Only public videos from the two legislature accounts qualify. Each recording part has its own ID. Exact video IDs allow a [Georgia Commons transcript](https://georgiacommons.org/state/legislative/meetings) to replace temporary notes. A scan also checks their [public API](https://georgiacommons.org/api) every third cycle.
3. When a Vimeo player exposes English WebVTT captions, the collector groups cues and extracts discussion, explicit decisions, next steps and bill mentions. The notes are quotations with playback links. The automated path makes no paid completion or speech requests. Manual AI analysis and manual tab capture are separate paid options.
4. The Windows helper polls for missing speech. Live broadcasts qualify immediately. Recorded video gets a 30-minute grace period for captions. The helper uses [faster-whisper](https://github.com/SYSTRAN/faster-whisper) on CPU with a pinned English tiny model. It reads only public, unencrypted, audio-only Vimeo HLS from verified accounts. It never uses a microphone, cookies, browser history or private recordings. It sends timestamped text to the collector and keeps only progress locally. A replay can replace the provisional live timeline. Long meetings may take several passes.
5. There are limits. Discovery considers the previous 21 days and the current public room listings. The speech queue considers the most recent 14 days. A short live stream can end between scans. New rooms, delayed publication, changing player formats, unavailable captions, missing dates, unavailable sessions, encrypted video or an offline PC may delay or prevent notes. Live times can be relative to capture start on sliding playlists. Public captions and replays remain eligible when the PC is offline.

## Controls

- Supabase owns the scheduler. Inspect `cron.job_run_details` and the non-secret control fields below. One-time scheduler tickets expire in two minutes. Each claim is atomic. A stale run becomes eligible for retry after three minutes.
- Windows Task Scheduler shows **LegisPulse Public Meeting Speech**. This is a limited, interactive user task every three minutes, on AC power only. It does not wake the computer. Disable it to stop CPU transcription. Cloud scans continue. The task uses two inference threads, targets 36 MiB of audio per pass and 512 MiB per UTC day, checked between segments. HTTP and playlist overhead and the last segment can increase network totals. The task's working directory contains `status.json` and the protected enrollment file. Do not commit that directory.
- To revoke a device, clear `device_hash` in the control row. To stop both components, set `enabled=false`. To cancel the schedule, run `select cron.unschedule('legivo-public-meetings');`. The website can still show existing notes. User captures, team notes and public broadcasts use separate tables.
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

On Windows use Python 3.12 and an isolated virtual environment with `requirements.txt`. Put the four files named in `CHECKSUMS` from [the pinned model](https://huggingface.co/Systran/faster-whisper-tiny.en/tree/0d3d19a32d3338f10357c0889762bd8d64bbdeba) in the device data directory's `model` subdirectory. The helper verifies them locally. Run `python -I worker.py --data DATA_DIRECTORY --enroll PROJECT_REF` once as the intended Windows user. Store only the returned fingerprint in the control row's `device_hash`. The credential remains protected by Windows DPAPI. Set the task action to that environment's `pythonw.exe` with arguments `-I "PATH_TO_WORKER/worker.py" --data "DATA_DIRECTORY"`, using absolute paths. Run a single instance with a four-minute limit, under the enrolling user, without elevated privileges. The installed copy of the helper needs to be updated separately when its code changes.

## Verification

Run `node --test staging/meetingAutomation.test.mjs`, `python worker/local-speech/test_worker.py` and the existing browser checks. The simulations cover live-to-replay transitions, duplicate delivery, failed submissions, permissions, publication provenance and timeline replacement. A zero exit code and an advancing `device_seen` timestamp show that a helper can reach the queue. They do not establish that any particular live broadcast is accessible.
