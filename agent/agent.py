"""Explicitly dispatched, audio-only Chakra worker."""

import asyncio
import json
import logging
import os
from uuid import UUID

import aiohttp
from dotenv import load_dotenv
from livekit.agents import (
    Agent,
    AgentServer,
    AgentSession,
    APIConnectOptions,
    AutoSubscribe,
    JobContext,
    SessionConnectOptions,
    StopResponse,
    cli,
    llm,
    room_io,
)
from livekit.plugins import gnani, openai, silero
from openai.types import Reasoning

from interviewer import RULES, Interview

load_dotenv(".env.local")
log = logging.getLogger("chakra")
server = AgentServer(num_idle_processes=1)


def prewarm(proc):
    proc.userdata["vad"] = silero.VAD.load()


server.setup_fnc = prewarm


class Control:
    def __init__(self, http, sid):
        self.http = http
        self.url = (
            os.environ["CHAKRA_INTERNAL_API_URL"].rstrip("/")
            + f"/internal/attempts/{sid}/"
        )
        self.headers = {"Authorization": "Bearer " + os.environ["CHAKRA_WORKER_SECRET"]}

    async def post(self, path, body=None):
        async with self.http.post(
            self.url + path,
            json=body or {},
            headers=self.headers,
            allow_redirects=False,
        ) as response:
            if response.status in (401, 403, 404, 409):
                raise PermissionError("Attempt is no longer active")
            response.raise_for_status()
            return await response.json()


class Interviewer(Agent):
    def __init__(self, interview, history):
        chat = llm.ChatContext.empty()
        for t in history:
            if t["complete"]:
                chat.add_message(
                    role="user" if t["speaker"] == "candidate" else "assistant",
                    content=t["content"],
                )
        super().__init__(instructions=RULES, chat_ctx=chat)
        self.interview = interview

    async def on_user_turn_completed(self, turn_ctx, new_message):
        if not self.interview.running or not self.interview.remaining:
            raise StopResponse()
        turn_ctx.truncate(max_items=16)
        turn_ctx.add_message(
            role="system",
            content=self.interview.guidance(new_message.text_content or ""),
        )


def voice(vad):
    no_retry = APIConnectOptions(max_retry=0, timeout=15)
    return AgentSession(
        vad=vad,
        stt=gnani.STT(model="prisma-v3.0", language="en-IN", use_streaming=True),
        llm=openai.responses.LLM(
            model="gpt-6-luna",
            service_tier="priority",
            reasoning=Reasoning(effort="low"),
            store=False,
        ),
        tts=gnani.TTS(
            model="timbre-v3.0",
            language="en-IN",
            voice="Shivani",
            synthesize_method="websocket",
        ),
        turn_handling={
            "turn_detection": "vad",
            "endpointing": {"min_delay": 0.6, "max_delay": 2.5},
            "interruption": {
                "enabled": True,
                "mode": "vad",
                "min_duration": 0.45,
                "resume_false_interruption": True,
            },
            "preemptive_generation": {"enabled": False},
        },
        conn_options=SessionConnectOptions(
            llm_conn_options=no_retry,
            stt_conn_options=no_retry,
            tts_conn_options=no_retry,
        ),
    )


async def background(control, interview):
    if interview.setup["mode"] == "general":
        return
    topic = None
    while True:
        if topic != interview.topic:
            topic = interview.topic
            interview.notes = []
            try:
                async with asyncio.timeout(2):
                    result = await control.post(
                        "context",
                        {
                            "question": (
                                interview.setup["role"] + " " + interview.skills[topic]
                            )[:1600]
                        },
                    )
                    if topic == interview.topic:
                        interview.notes = result["background"]
            except (TimeoutError, aiohttp.ClientError):
                log.warning(
                    "Background unavailable. Continuing with the interview rubric."
                )
        await asyncio.sleep(0.4)


async def save(control, queue):
    while True:
        turn = await queue.get()
        try:
            for delay in (0, 0.3, 1):
                try:
                    await asyncio.sleep(delay)
                    await control.post("turns", turn)
                    break
                except (TimeoutError, aiohttp.ClientError):
                    if delay == 1:
                        raise
        finally:
            queue.task_done()


async def run(ctx, control):
    room = ctx.room
    await ctx.connect(auto_subscribe=AutoSubscribe.AUDIO_ONLY)
    claim = await control.post(
        "claim", {"room": room.name, "identity": room.local_participant.identity}
    )
    control.headers["X-Attempt-Lease"] = claim["lease"]
    interview = Interview(claim)
    session = voice(ctx.proc.userdata["vad"])
    queue = asyncio.Queue(maxsize=32)
    closed = asyncio.Event()
    session.on("close", lambda _: closed.set())

    @session.on("conversation_item_added")
    def committed(ev):
        item = ev.item
        if (
            interview.running
            and isinstance(item, llm.ChatMessage)
            and item.role in ("user", "assistant")
        ):
            turn = interview.saved_turn(item)
            if turn:
                queue.put_nowait(turn)

    def silence():
        if interview.running:
            interview.running = False
            session.input.set_audio_enabled(False)
            session.interrupt(force=True)

    @room.on("participant_disconnected")
    def left(participant):
        if participant.identity == claim["participant"]:
            silence()

    await session.start(
        room=room,
        agent=Interviewer(interview, claim["turns"]),
        room_options=room_io.RoomOptions(
            participant_identity=claim["participant"],
            text_input=False,
            video_input=False,
            close_on_disconnect=False,
        ),
        record=False,
    )
    session.input.set_audio_enabled(False)
    tasks = [
        asyncio.create_task(save(control, queue)),
        asyncio.create_task(background(control, interview)),
    ]
    try:
        while room.isconnected() and not closed.is_set():
            for task in tasks:
                if task.done():
                    task.result()
            state = await control.post("heartbeat")
            if state["state"] == "finished":
                break
            if (
                state["state"] != "running"
                or claim["participant"] not in room.remote_participants
            ):
                silence()
                await asyncio.sleep(1)
                continue
            first = not interview.running
            interview.sync(state)
            if interview.remaining <= 0:
                break
            if first:
                session.input.set_audio_enabled(True)
                action = interview.guidance()
                if not interview.had_turns:
                    action = (
                        "Introduce yourself once as Chakra, the AI interviewer. "
                        + action
                    )
                interview.had_turns = True
                session.generate_reply(instructions=action)
            elif state.get("repeat") != interview.repeat:
                interview.repeat = state.get("repeat")
                if interview.question:
                    session.interrupt(force=True)
                    session.say(interview.question)
            await asyncio.sleep(min(1.5, interview.remaining))
            if interview.remaining <= 0:
                silence()
                await control.post("finish")
                break
    finally:
        silence()
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        await session.aclose()


@server.rtc_session(agent_name="chakra")
async def entrypoint(ctx: JobContext):
    try:
        sid = UUID(json.loads(ctx.job.metadata)["attempt"])
        if ctx.room.name != "chakra-" + str(sid):
            return
        async with aiohttp.ClientSession(
            timeout=aiohttp.ClientTimeout(total=6)
        ) as http:
            await run(ctx, Control(http, sid))
    except (PermissionError, KeyError, ValueError, aiohttp.ClientError, TimeoutError):
        log.warning("Session closed or authorization unavailable.")
    finally:
        ctx.shutdown()


if __name__ == "__main__":
    cli.run_app(server)
