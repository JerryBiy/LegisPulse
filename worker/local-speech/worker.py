"""No paid APIs. Transcribe only public Georgia broadcasts listed by the collector."""
import argparse
import hashlib
import io
import json
import os
import re
import secrets
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from functools import lru_cache
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

MODEL = "Systran/faster-whisper-tiny.en"
REVISION = "0d3d19a32d3338f10357c0889762bd8d64bbdeba"
CHECKSUMS = {
  "config.json": "14b1b421a90349bc551b881461426b561a874049cb9e4c4864f2ca384f6a7cc5",
  "tokenizer.json": "929c5252409436dce1b38a75d1abbcb5e132d170d8e324e4e04ed915fa2d22df",
  "vocabulary.txt": "ff77588746d3a2595d32ab5b69ffd7b95ce2441ac57533cb66fc3eb575a115cf",
  "model.bin": "1a5afae06a4db91c975c9a9d78be5cc110ee4ea022ad57d55492e4550e936b2a"
}
OWNERS = {138794257, 138794852}
DAY_LIMIT = 512 * 1024 * 1024
PASS_LIMIT = 36 * 1024 * 1024


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def save(path, data):
    temp = path.with_suffix(".writing")
    temp.write_text(json.dumps(data), encoding="utf-8")
    temp.replace(path)


def check_model(folder):
    for name, digest in CHECKSUMS.items():
        with (folder / name).open("rb") as f:
            if hashlib.file_digest(f, "sha256").hexdigest() != digest:
                raise ValueError("model verification failed")


def register(folder, project):
    import win32crypt

    if not re.fullmatch("[a-z0-9]{20}", project):
        raise ValueError("invalid project reference")
    target = folder / "device.private"
    if target.exists():
        raise ValueError("already enrolled")
    key = secrets.token_hex(32).encode("ascii")
    sealed = win32crypt.CryptProtectData(key, "LegisPulse speech", project.encode("ascii"), None, None, 1)
    with target.open("xb") as f:
        f.write(sealed)
    save(folder / "project.json", {"project": project})
    # Only the one-way fingerprint goes to the operator.
    print(hashlib.sha256(key).hexdigest())


def endpoint(folder):
    import win32crypt

    ref = json.loads((folder / "project.json").read_text())["project"]
    if not re.fullmatch("[a-z0-9]{20}", ref):
        raise ValueError("invalid project")
    sealed = (folder / "device.private").read_bytes()
    key = win32crypt.CryptUnprotectData(sealed, ref.encode("ascii"), None, None, 1)[1]
    url = "https://" + ref + ".supabase.co/functions/v1/meeting-sweep"

    def post(message):
        raw = json.dumps(message, ensure_ascii=False).encode()
        if len(raw) > 480000:
            raise ValueError("submission size")
        request = Request(url, data=raw, headers={"Content-Type": "application/json",
                                                  "X-Legivo-Device": key.decode("ascii")})
        with build_opener(NoRedirect).open(request, timeout=18) as res:
            return json.loads(res.read(20000))
    return post


def media(url, limit=2000000):
    parsed = urlsplit(url)
    if (parsed.scheme != "https" or parsed.port or parsed.username is not None
            or not (parsed.hostname or "").endswith((".vimeocdn.com", ".vimeo.com"))):
        raise ValueError("untrusted host")
    with build_opener(NoRedirect).open(url, timeout=12) as r:
        body = r.read(limit + 1)
        if len(body) > limit:
            raise ValueError("unexpected media size")
        return body


def playlist(video):
    import m3u8

    if not re.fullmatch("[1-9][0-9]{5,14}", video):
        raise ValueError("invalid recording")
    config = json.loads(media("https://player.vimeo.com/video/" + video + "/config"))
    public = config["video"]
    if (public["privacy"] != "anybody" or str(public["id"]) != video
            or int(public["owner"]["id"]) not in OWNERS):
        raise ValueError("not a public Georgia recording")
    hls = config["request"]["files"]["hls"]
    master_url = hls["cdns"][hls["default_cdn"]]["url"]
    master = m3u8.loads(media(master_url).decode(), uri=master_url)
    audio = next(track.absolute_uri for track in master.media if track.type == "AUDIO" and track.uri)
    return m3u8.loads(media(audio, 5000000).decode(), uri=audio)


def window(stream, cursor, live):
    # DVR archives start at zero. A live playlist can drop old segments.
    if not stream.segments or not live and not stream.is_endlist:
        return None
    base = stream.media_sequence or 0
    pos = max(cursor.get("next", base) - base, 0)
    if pos >= len(stream.segments):
        return None
    segments, seconds = [], 0
    for seg in stream.segments[pos:pos + 60]:
        if seg.byterange or seg.key and seg.key.method != "NONE" or not 0 < seg.duration <= 30:
            raise ValueError("unsupported media")
        if segments and (seg.discontinuity or str(seg.init_section) != str(segments[0].init_section)):
            break
        segments.append(seg)
        seconds += seg.duration
        if seconds >= 85:
            break
    if not live or base == 0:
        offset = sum(s.duration for s in stream.segments[:pos])
    else:
        offset = cursor.get("offset", 0)
        if cursor and base > cursor.get("next", base):
            offset += (base - cursor["next"]) * stream.segments[0].duration
    result = {"next": base + pos + len(segments), "offset": offset + seconds, "live": live}
    return offset, segments, result, bool(not live and stream.is_endlist and pos + len(segments) == len(stream.segments))


def read_audio(segments):
    init = segments[0].init_section
    head = media(init.absolute_uri, 200000) if init else b""
    with ThreadPoolExecutor(max_workers=3) as pool:
        parts = pool.map(lambda s: media(s.absolute_uri, 600000), segments)
        return head + b"".join(parts)


def decode(blob):
    import av
    import numpy as np

    pcm = []
    with av.open(io.BytesIO(blob), mode="r", options={"protocol_whitelist": "pipe,data"}) as stream:
        audio = av.AudioResampler(format="flt", layout="mono", rate=16000)
        for frame in stream.decode(audio=0):
            frame.pts = None
            for chunk in audio.resample(frame):
                pcm.append(chunk.to_ndarray().reshape(-1))
            if len(pcm) > 14000:
                raise ValueError("window size")
        for chunk in audio.resample(None):
            pcm.append(chunk.to_ndarray().reshape(-1))
    return np.concatenate(pcm) if pcm else np.array([], dtype=np.float32)


@lru_cache(maxsize=1)
def load_model(path):
    check_model(path)
    from faster_whisper import WhisperModel
    return WhisperModel(str(path), device="cpu", compute_type="int8", cpu_threads=2, local_files_only=True)


def recognize(blob, offset, model_path):
    audio = decode(blob)
    if len(audio) < 3200 or len(audio) > 16000 * 130:
        return []
    parts, _ = load_model(model_path).transcribe(
        audio, language="en", beam_size=1, vad_filter=True, condition_on_previous_text=False)
    return [{"seconds": round(offset + p.start, 2), "text": p.text.strip()}
            for p in parts if p.text.strip() and p.no_speech_prob < .75 and p.avg_logprob > -1.2]


def handle(job, state, post, model_path):
    video = job["video_id"]
    live = job["status"] == "live"
    progress = state["positions"].get(video, {})
    if progress.get("live") != live:
        progress = {}
    piece = window(playlist(video), progress, live)
    if not piece:
        return False
    offset, segments, following, complete = piece
    blob = read_audio(segments)
    state["bytes"] += len(blob)
    new = recognize(blob, offset, model_path)
    # Never send audio, stream URLs, or anything from the microphone.
    if new or complete and progress.get("heard"):
        response = post({"action": "submit", "id": video, "turns": new, "complete": complete,
                         "restart": not live and not progress.get("heard", False)})
        if not response.get("saved"):
            return False
    following["heard"] = bool(new or progress.get("heard"))
    state["positions"][video] = following
    return not complete


def run(folder):
    os.environ.update({"HF_HUB_OFFLINE": "1", "OMP_NUM_THREADS": "2", "OPENBLAS_NUM_THREADS": "1"})
    post = endpoint(folder)
    status_path = folder / "status.json"
    current = datetime.now(timezone.utc)
    state = json.loads(status_path.read_text()) if status_path.exists() else {}
    date = current.date().isoformat()
    if state.get("date") != date:
        state.update(date=date, bytes=0)
    state.update(last_poll=current.isoformat(), errors=0, windows=0)
    try:
        jobs = post({"action": "poll"})["jobs"]
        state["queued"] = len(jobs)
        state["positions"] = {k: v for k, v in state.get("positions", {}).items()
                              if any(j["video_id"] == k for j in jobs)}
        deadline = time.monotonic() + 140
        ceiling = min(DAY_LIMIT, state["bytes"] + PASS_LIMIT)
        todo = list(jobs)
        while todo and time.monotonic() < deadline and state["bytes"] < ceiling:
            job = todo.pop(0)
            try:
                if handle(job, state, post, folder / "model"):
                    todo.append(job)
                state["windows"] += 1
            except Exception as err:
                state.update(errors=state["errors"]+1, last_error=type(err).__name__)
            save(status_path, state)
    except Exception as err:
        state.update(errors=state["errors"]+1, last_error=type(err).__name__)
    save(status_path, state)
    return int(state["errors"] > 0)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--data", required=True, type=Path)
    parser.add_argument("--enroll")
    args = parser.parse_args()
    if args.enroll:
        args.data.mkdir(exist_ok=True, parents=True)
        register(args.data, args.enroll)
    else:
        raise SystemExit(run(args.data))
