"""CPU worker contract tests. Unit cases run with just Python 3.11+."""
import json
from pathlib import Path
import shutil
import subprocess
import sys
from unittest import TestCase, main, skipUnless
from unittest.mock import MagicMock, patch

import cloud
from test_worker import stream

JOB = {"video_id": "12345678", "status": "pending", "position": {}}


class CloudSpeech(TestCase):
    def test_invalid_id_status_and_progress_rejected_before_fetch(self):
        with patch.object(cloud.worker, "playlist") as playlist:
            for update in ({"video_id": "https://example.org"}, {"status": "ready"},
                           {"position": {"next": -1, "offset": 0, "live": False, "heard": False}}):
                with self.assertRaises(ValueError):
                    cloud.process({**JOB, **update})
            playlist.assert_not_called()

    def test_wait_when_replay_not_available(self):
        with patch.object(cloud.worker, "playlist", return_value=stream(2, ended=False)):
            self.assertEqual(cloud.process(JOB), {"wait": True})

    def test_replay_restarts_after_live_and_advances_through_silence(self):
        old = {"next": 100, "offset": 86, "live": True, "heard": True}
        with patch.object(cloud.worker, "playlist", return_value=stream(40)), \
                patch.object(cloud.worker, "read_audio", return_value=b"audio"), \
                patch.object(cloud, "decode", return_value=[1]), \
                patch.object(cloud, "recognize", side_effect=[[{"seconds": 0, "text": "Hearing."}], []]):
            part = cloud.process({**JOB, "position": old})
            self.assertEqual(set(part), {"position", "turns", "bytes", "restart", "complete"})
            self.assertEqual(part["position"], {"next": 29, "offset": 87, "live": False, "heard": True})
            self.assertEqual((part["bytes"], part["restart"], part["complete"]), (5, True, False))
            last = cloud.process({**JOB, "position": part["position"]})
            self.assertEqual(last["position"]["next"], 40)
            self.assertEqual((last["turns"], last["restart"], last["complete"]), ([], False, True))

    def test_rehearsal_shows_only_a_growing_live_prefix_of_fixed_public_recording(self):
        job = {"video_id": "1170095830", "status": "live", "replay": True}
        with patch.object(cloud.worker, "playlist", side_effect=lambda _: stream(40)), \
                patch.object(cloud.worker, "read_audio", return_value=b"audio"), \
                patch.object(cloud, "decode", return_value=[1]), \
                patch.object(cloud, "recognize", return_value=[]):
            with self.assertRaises(ValueError):
                cloud.process({**job, "video_id": "12345678"})
            first = cloud.process(job)
            self.assertFalse(first["complete"] or first["end_of_broadcast"])
            self.assertEqual(first["position"], {"next": 29, "offset": 87, "live": True, "heard": False})
            next_part = cloud.process({**job, "position": first["position"]})
            self.assertTrue(next_part["end_of_broadcast"])
            self.assertFalse(next_part["complete"])
            self.assertEqual(next_part["position"]["next"], 40)

    def test_isolated_noise_is_not_evidence_but_short_responses_survive(self):
        engine = MagicMock()
        snippets = ["D", "THE", "and", "Yes", "No", "Aye", "second"]
        streams = []
        for text in snippets:
            stream = MagicMock()
            stream.result.text, stream.result.timestamps = text, [0.0]
            streams.append(stream)
        engine.create_stream.side_effect = streams
        slices = [(i * cloud.RATE, [100]) for i in range(len(streams))]
        with patch.object(cloud, "recognizer", return_value=engine), \
                patch.object(cloud, "slices", return_value=slices), patch.object(cloud, "SLICE", 2):
            words = cloud.recognize([], 0)
        self.assertEqual([s["text"] for s in words], snippets[3:])

    def test_bounded_slices_cover_every_sample(self):
        samples = cloud.array("h", [1]) * (cloud.RATE * 85)
        start = 0
        for offset, chunk in cloud.slices(samples):
            self.assertEqual(start, offset)
            self.assertLessEqual(len(chunk), cloud.SLICE)
            start += len(chunk)
        self.assertEqual(start, len(samples))

    def test_decoder_receives_bytes_only_and_no_network_protocol(self):
        with patch.object(cloud.subprocess, "run") as run:
            run.return_value.stdout = bytes(8)
            self.assertEqual(len(cloud.decode(b"sample")), 4)
            args = run.call_args.args[0]
            self.assertEqual(args[args.index("-protocol_whitelist")+1], "pipe")
            self.assertEqual(args[args.index("-i")+1], "pipe:0")
            self.assertEqual(run.call_args.kwargs["input"], b"sample")

    @skipUnless(shutil.which("ffmpeg") and cloud.PACKAGES.is_dir(), "cloud build required")
    def test_installed_asr_on_verified_speech(self):
        result = subprocess.run([sys.executable, "-B", "-S", str(Path(cloud.__file__)), "--check"],
                                capture_output=True, check=True, timeout=90)
        report = json.loads(result.stdout)
        self.assertTrue(report["ok"])
        self.assertGreater(report["peak_mb"], 0)
        self.assertGreater(report["elapsed_ms"], 0)


if __name__ == "__main__":
    main()
