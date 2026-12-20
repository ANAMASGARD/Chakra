"""A controlled room, STT close events and HTTP responses. No network."""

import asyncio
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

from livekit.agents import llm

import agent
from interviewer import Interview


def user(ident, start, end):
    return llm.ChatMessage(
        id=ident,
        role="user",
        content=["A final technical answer"],
        metrics={"started_speaking_at": start, "stopped_speaking_at": end},
    )


class WorkerEnd(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.clock = 100
        self.handlers = {}
        self.posts = []
        self.saved = []
        self.writing = asyncio.Event()
        self.release = asyncio.Event()
        self.closed = asyncio.Event()
        self.session = Mock(user_state="listening", agent_state="listening")
        self.session.on = lambda name, fn=None: (
            self.handlers.update({name: fn})
            if fn
            else lambda cb: self.handlers.setdefault(name, cb)
        )
        self.session.start = AsyncMock()
        self.session.aclose = self.close
        self.session.generate_reply.side_effect = self.speak
        self.room = Mock(remote_participants={"candidate": True}, name="room")
        self.room.local_participant.identity = "worker"
        self.room.on = self.session.on
        self.ctx = Mock(room=self.room, connect=AsyncMock())
        self.ctx.proc.userdata = {"vad": None}
        self.control = Mock(headers={}, post=self.post)
        self.state = {
            "state": "running",
            "startedAt": "1970-01-01T00:00:00+00:00",
            "deadline": "1970-01-01T00:03:00+00:00",
            "avatarAllowed": False,
        }
        self.failures = 0
        self.late = True
        self.lost_ack = False

    def emit(self, item):
        self.handlers["conversation_item_added"](SimpleNamespace(item=item))

    def speak(self, **kwargs):
        self.emit(user("one", 11, 15))
        self.emit(user("two", 23, 28))
        self.handlers["user_state_changed"](
            SimpleNamespace(
                old_state="speaking",
                new_state="listening",
                speech_timestamp=99,
                created_at=100,
            )
        )
        self.clock = 180

    async def close(self):
        if self.late:
            self.handlers["user_input_transcribed"](
                SimpleNamespace(is_final=True, transcript="A final technical answer")
            )
            self.emit(user("late", 88, 99))
        self.closed.set()

    async def post(self, path, body=None):
        self.posts.append((path, body))
        if path == "claim":
            return self.state | {
                "setup": {
                    "role": "Engineer",
                    "mode": "general",
                    "rubric": "SQL",
                    "template": "",
                    "context": "",
                },
                "lease": "lease",
                "checkpoint": {},
                "participant": "candidate",
                "turns": [],
                "turnCount": 0,
            }
        if path == "heartbeat":
            return self.state
        if path == "finish":
            return self.state | {
                "state": "finalizing",
                "cutoff": self.state["deadline"],
            }
        if path == "turns":
            self.writing.set()
            await self.release.wait()
            if self.failures:
                self.failures -= 1
                raise TimeoutError
            self.saved.append(body["id"])
            return {"saved": True}
        if path == "ack" and self.lost_ack:
            self.lost_ack = False
            raise TimeoutError
        return {"state": "finished"}

    async def run_room(self):
        with (
            patch.object(agent, "voice", return_value=self.session),
            patch.object(
                agent,
                "Interview",
                side_effect=lambda claim: Interview(claim, clock=lambda: self.clock),
            ),
            patch.object(
                agent, "TranscriptSynchronizer", return_value=Mock(aclose=AsyncMock())
            ),
        ):
            async with asyncio.timeout(7):
                await agent.run(self.ctx, self.control)

    async def test_worker_finishes_only_after_close_and_delayed_saves(self):
        task = asyncio.create_task(self.run_room())
        try:
            await asyncio.wait_for(self.writing.wait(), 2)
            self.assertNotIn("ack", [p for p, _ in self.posts])
        finally:
            self.release.set()
            await task
        self.assertTrue(self.closed.is_set())
        self.assertEqual(self.saved, ["one", "two", "late"])
        self.assertEqual(self.posts[-1], ("ack", {"count": 3, "failed": False}))
        self.session.clear_user_turn.assert_not_called()

    async def test_temporary_save_failure_and_lost_ack_retry_identically(self):
        self.release.set()
        self.failures = 1
        self.lost_ack = True
        await self.run_room()
        self.assertEqual(self.saved, ["one", "two", "late"])
        self.assertEqual(
            [b["id"] for p, b in self.posts if p == "turns"],
            ["one", "one", "two", "late"],
        )
        self.assertEqual(
            [b for p, b in self.posts if p == "ack"],
            [{"count": 3, "failed": False}] * 2,
        )
        self.emit(user("after-seal", 98, 99))
        self.assertEqual(self.saved, ["one", "two", "late"])

    async def test_exhausted_save_cannot_report_success(self):
        self.release.set()
        self.failures = 3
        with self.assertLogs("chakra", level="WARNING") as logs:
            await self.run_room()
        self.assertNotIn("technical answer", str(logs.output))
        self.assertEqual(sum(p == "turns" for p, _ in self.posts), 3)
        self.assertEqual(self.posts[-1], ("ack", {"count": 3, "failed": True}))

    async def test_no_stt_final_for_pending_speech(self):
        self.release.set()
        self.late = False
        await self.run_room()
        self.assertEqual(self.saved, ["one", "two"])
        self.assertEqual(self.posts[-1], ("ack", {"count": 2, "failed": True}))

    async def test_interrupted_speech_is_not_complete_on_close(self):
        self.release.set()
        self.session.user_state = "speaking"
        await self.run_room()
        self.assertNotIn("late", self.saved)
        self.assertTrue(self.posts[-1][1]["failed"])

    async def test_delayed_turn_after_deadline_cannot_be_saved(self):
        self.release.set()

        async def close():
            self.emit(user("late", 88, 99))
            self.emit(user("outside", 179, 181))

        self.session.aclose = close
        await self.run_room()
        self.assertEqual(self.saved, ["one", "two", "late"])
        self.assertEqual(self.posts[-1], ("ack", {"count": 3, "failed": False}))

    async def test_stop_response_can_preserve_completed_speech_without_a_reply(self):
        from livekit.agents import StopResponse

        self.release.set()
        self.late = False

        async def close():
            interviewer = self.session.start.call_args.kwargs["agent"]
            with self.assertRaises(StopResponse):
                await interviewer.on_user_turn_completed(None, user("boundary", 88, 99))

        self.session.aclose = close
        await self.run_room()
        self.assertEqual(self.saved, ["one", "two", "boundary"])

    def leave(self, **kwargs):
        self.speak()
        self.clock = 100
        self.handlers["participant_disconnected"](SimpleNamespace(identity="candidate"))
        self.state = self.state | {
            "state": "finalizing",
            "cutoff": "1970-01-01T00:01:40+00:00",
        }

    async def test_disconnect_before_manual_end_heartbeat_keeps_pending_stt(self):
        self.release.set()

        self.session.generate_reply.side_effect = self.leave
        await self.run_room()
        self.assertEqual(self.saved, ["one", "two", "late"])
        self.assertNotIn("finish", [p for p, _ in self.posts])
        self.assertEqual(self.posts[-1], ("ack", {"count": 3, "failed": False}))

    async def test_temporary_final_heartbeat_failure_retries_and_receives_cutoff(self):
        self.release.set()

        self.session.generate_reply.side_effect = self.leave
        retry = True

        async def fail_once(path, body=None):
            nonlocal retry
            if path == "heartbeat" and retry and self.state["state"] == "finalizing":
                retry = False
                raise TimeoutError
            return await self.post(path, body)

        self.control.post = fail_once
        await self.run_room()
        self.assertFalse(retry)
        self.assertEqual(self.posts[-1], ("ack", {"count": 3, "failed": False}))

    async def test_real_vad_end_can_date_a_late_item_without_stt_timing(self):
        self.release.set()

        async def close():
            self.emit(
                llm.ChatMessage(
                    id="late", role="user", content=["An answer"], created_at=182
                )
            )

        self.session.aclose = close
        await self.run_room()
        last = [b for p, b in self.posts if p == "turns"][-1]
        self.assertEqual((last["id"], last["end"]), ("late", 99000))
        self.assertLessEqual(last["start"], last["end"])
        self.assertEqual(self.posts[-1], ("ack", {"count": 3, "failed": False}))

    async def test_duplicate_callback_has_one_count_and_identical_delivery(self):
        self.release.set()

        async def close():
            self.emit(user("late", 88, 99))
            self.emit(user("late", 88, 99))

        self.session.aclose = close
        await self.run_room()
        self.assertEqual(self.posts[-1], ("ack", {"count": 3, "failed": False}))

    async def test_queued_write_can_finish_during_cancelled_worker_shutdown(self):
        self.session.generate_reply.side_effect = lambda **kwargs: self.emit(
            user("one", 11, 15)
        )
        self.late = False
        task = asyncio.create_task(self.run_room())
        await asyncio.wait_for(self.writing.wait(), 2)
        task.cancel()
        await asyncio.wait_for(self.closed.wait(), 2)
        self.release.set()
        with self.assertRaises(asyncio.CancelledError):
            await task
        self.assertEqual(self.saved, ["one"])
        self.assertNotIn("ack", [path for path, body in self.posts])

    async def test_forced_ai_interrupt_cannot_block_final_candidate_write(self):
        self.release.set()

        def interrupt(**kwargs):
            self.emit(
                llm.ChatMessage(
                    role="assistant",
                    content=["One last"],
                    interrupted=True,
                    metrics={"started_speaking_at": 98, "stopped_speaking_at": 100.1},
                )
            )

        self.session.interrupt.side_effect = interrupt
        self.session.generate_reply.side_effect = self.leave
        await self.run_room()
        self.assertEqual(self.saved, ["one", "two", "late"])
