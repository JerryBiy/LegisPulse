"""Synthetic, offline tests for the speech helper."""
from types import SimpleNamespace as Row
from unittest import TestCase, main
from unittest.mock import patch

import worker


def stream(count, base=0, ended=True):
    return Row(media_sequence=base, is_endlist=ended, segments=[
        Row(duration=3, key=None, byterange=None, init_section=None, discontinuity=False)
        for _ in range(count)
    ])


class SpeechHelper(TestCase):
    def test_disallows_other_hosts_and_unverified_sources(self):
        for url in ("file:///temp/test", "https://vimeo.com.example.com/data",
                    "http://player.vimeo.com/video/1", "https://user@captions.vimeo.com/test"):
            with self.assertRaises(ValueError):
                worker.media(url)
        with patch.object(worker, "media", return_value=b'{"video":{"privacy":"unlisted"}}'):
            with self.assertRaises(ValueError):
                worker.playlist("12345678")

    def test_replay_cursor_and_live_window(self):
        s = stream(40)
        offset, batch, cursor, done = worker.window(s, {}, False)
        self.assertFalse(done)
        self.assertEqual((offset, len(batch)), (0, 29))
        offset, batch, cursor, done = worker.window(s, cursor, False)
        self.assertTrue(done)
        self.assertEqual((offset, len(batch)), (87, 11))
        self.assertIsNone(worker.window(s, cursor, False))
        live = stream(10, base=105, ended=False)
        self.assertIsNone(worker.window(live, {}, False))
        offset, batch, cursor, done = worker.window(live, {"next": 109, "offset": 42}, True)
        self.assertEqual((offset, len(batch), done), (42, 6, False))
        live.segments[0].key = Row(method="AES-128")
        with self.assertRaises(ValueError):
            worker.window(live, {}, True)

    def test_failed_submission_does_not_advance_and_no_audio_is_sent(self):
        state = {"positions": {}, "bytes": 0}
        commands = []
        job = {"video_id": "12345678", "status": "pending"}
        with patch.object(worker, "playlist", return_value=stream(15)), \
                patch.object(worker, "read_audio", return_value=b"sample audio"), \
                patch.object(worker, "recognize", return_value=[{"seconds": 1, "text": "The motion passes."}]):
            worker.handle(job, state, lambda msg: {"saved": False}, None)
            self.assertEqual(state["positions"], {})

            def send(message):
                commands.append(message)
                return {"saved": True}

            worker.handle(job, state, send, None)
        self.assertEqual(state["positions"][job["video_id"]]["next"], 15)
        self.assertEqual(set(commands[0]), {"action", "id", "turns", "complete", "restart"})
        self.assertTrue(commands[0]["complete"])
        self.assertNotIn("sample audio", str(commands))


if __name__ == "__main__":
    main()
