"""Stateless CPU speech for one window of a public Georgia broadcast."""
from array import array
import json
import math
import os
import re
import subprocess
import sys
import time

from install_cloud import FILES, FOLDER, PACKAGES, verified
import worker

# No Windows enrollment, database client, model hub client or provider credentials.
sys.path.insert(0, str(PACKAGES))
os.environ.update(OMP_NUM_THREADS="1", OPENBLAS_NUM_THREADS="1")
RATE = 16000
MAX_SAMPLES = RATE * 130
# Keep more of each sentence in context while fitting the free instance.
SLICE = RATE * 74 // 10


def peak_memory():
    if sys.platform == "win32":
        import ctypes
        counters = (ctypes.c_size_t * 10)()
        if not ctypes.windll.kernel32.K32GetProcessMemoryInfo(
                ctypes.c_void_p(-1), ctypes.byref(counters), ctypes.sizeof(counters)):
            return None
        return round(counters[1] / 1048576, 1)
    import resource
    return round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024, 1)


def decode(blob):
    # The shared HLS reader has already fetched and bounded the media. The
    # decoder receives bytes only and cannot follow files or network URLs.
    result = subprocess.run([
        "ffmpeg", "-v", "error", "-nostdin", "-max_alloc", "16777216",
        "-protocol_whitelist", "pipe", "-format_whitelist", "mov,mp4,m4a,3gp,3g2,mj2,mpegts,aac,mp3,wav",
        "-threads", "1", "-filter_threads", "1", "-i", "pipe:0", "-map", "0:a:0",
        "-vn", "-ac", "1", "-ar", str(RATE), "-t", "131", "-f", "s16le", "pipe:1",
    ], input=blob, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, check=True, timeout=35)
    if not 0 < len(result.stdout) <= MAX_SAMPLES * 2:
        raise ValueError("invalid audio size")
    return array("h", result.stdout)


def recognizer():
    import sherpa_onnx
    if not all(verified(FOLDER / name, digest) for name, digest in FILES.items()):
        raise ValueError("unverified speech assets")
    return sherpa_onnx.OfflineRecognizer.from_transducer(
        **{part: str(FOLDER / f"{part}-epoch-99-avg-1.int8.onnx")
           for part in ("encoder", "decoder", "joiner")},
        tokens=str(FOLDER / "tokens.txt"), num_threads=1,
        decoding_method="greedy_search", provider="cpu")


def slices(samples):
    # Clip short passages near a pause, keeping inference memory bounded.
    begin = 0
    while begin < len(samples):
        end = min(begin + SLICE, len(samples))
        if end < len(samples):
            candidates = range(end - RATE, end, RATE // 40)
            end = min(candidates, key=lambda i: sum(abs(x) for x in samples[i-320:i+320:8]))
        yield begin, samples[begin:end]
        begin = end


def recognize(samples, offset):
    engine = recognizer()
    turns = []
    for begin, chunk in slices(samples):
        if not any(abs(a) > 12 for a in chunk):
            continue
        stream = engine.create_stream()
        # Uniform dimensions allow ONNX Runtime to reuse its allocations.
        audio = array("f", (sample / 32768 for sample in chunk))
        audio.extend(array("f", [0]) * (SLICE - len(chunk)))
        stream.accept_waveform(RATE, audio)
        engine.decode_stream(stream)
        result = stream.result
        text = result.text.strip()
        # Isolated articles and single letters can be emitted by room noise.
        # Preserve short votes and responses (aye, no, yes, second, etc.).
        if not text or re.fullmatch(r"(?:[a-z]|the|and|uh|um)", text, re.IGNORECASE):
            continue
        first = result.timestamps[0] if result.timestamps else 0
        if not 0 <= first < len(chunk) / RATE:
            continue
        seconds = round(offset + begin / RATE + first, 2)
        if seconds >= 86400 or len(text) > 1500:
            raise ValueError("unexpected transcription")
        turns.append({"seconds": seconds, "text": text})
    return turns


def process(job):
    video = job.get("video_id")
    if not isinstance(video, str) or not re.fullmatch(r"[1-9][0-9]{5,14}", video):
        raise ValueError("invalid recording")
    if job.get("status") not in ("pending", "partial", "live"):
        raise ValueError("invalid status")
    live = job["status"] == "live"
    cursor = job.get("position", {})
    if not isinstance(cursor, dict):
        raise ValueError("invalid position")
    if cursor.get("live") is not live:
        cursor = {}
    if cursor and (type(cursor.get("next")) is not int or not 0 <= cursor["next"] < 2**53
                   or not math.isfinite(cursor["offset"]) or not 0 <= cursor["offset"] < 86400
                   or type(cursor.get("heard")) is not bool):
        raise ValueError("invalid cursor")
    stream = worker.playlist(video)
    simulated = job.get("replay") is True and live
    if simulated:
        if video != "1170095830" or not stream.is_endlist or stream.media_sequence:
            raise ValueError("unverified rehearsal")
        # Expose only the next part of the fixed recording as an expanding live
        # playlist. Let the usual segment selector and recognizer do all work.
        total = len(stream.segments)
        visible = cursor.get("next", 0)
        seconds = 0
        while visible < total and seconds < 85:
            seconds += stream.segments[visible].duration
            visible += 1
        stream.segments = stream.segments[:visible]
        stream.is_endlist = False
    part = worker.window(stream, cursor, live)
    if not part:
        return {"wait": True}
    offset, segments, following, complete = part
    blob = worker.read_audio(segments)
    size = len(blob)
    samples = decode(blob)
    del blob
    turns = recognize(samples, offset)
    following["heard"] = bool(cursor.get("heard") or turns)
    return {"turns": turns, "position": following, "complete": complete, "bytes": size,
            "restart": bool(not live and turns and not cursor.get("heard")),
            **({"end_of_broadcast": following["next"] >= total} if simulated else {})}


def check():
    started = time.monotonic()
    # Exercise the production decoder and real inference. No meeting needed.
    samples = decode((FOLDER / "test_wavs/0.wav").read_bytes())
    turns = recognize(samples, 0)
    if "EARLY NIGHTFALL" not in " ".join(t["text"] for t in turns).upper():
        raise RuntimeError("reference sample transcription failed")
    return {"ok": True, "model": "zipformer-small-en-int8", "peak_mb": peak_memory(),
            "elapsed_ms": round((time.monotonic() - started) * 1000),
            "cpu_ms": round(time.process_time() * 1000)}


if __name__ == "__main__":
    try:
        if sys.argv[1:] == ["--check"]:
            answer = check()
        elif len(sys.argv) == 1:
            raw = sys.stdin.buffer.read(4097)
            if len(raw) > 4096:
                raise ValueError("invalid request size")
            answer = process(json.loads(raw))
        else:
            raise ValueError("unknown operation")
        print(json.dumps(answer, allow_nan=False, separators=(",", ":")))
    except Exception as exc:
        # Media exceptions can include signed links. Keep those out of logs.
        print("Public speech unavailable:", type(exc).__name__, getattr(exc, "code", 0), file=sys.stderr)
        sys.exit(1)
