"""Explicitly dispatched Chakra interviewer. One room per verified attempt."""

import asyncio
import json
import logging
import os
from pathlib import Path
from uuid import UUID

import aiohttp
from dotenv import dotenv_values, load_dotenv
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
from livekit.agents.voice.transcription import TranscriptSynchronizer
from livekit.plugins import gnani, openai, silero
from openai.types import Reasoning

from avatar import PROFILES, InterviewAvatar, start_avatar
from captions import Captions
from interviewer import RULES, Interview, safe_question

AGENT_DIR = Path(__file__).resolve().parent
load_dotenv(AGENT_DIR / ".env.local")
# In a checkout the optional avatar key may live beside the web and API projects.
# Import only this key. LiveKit Cloud supplies it via worker secrets.
if not os.getenv("SIMLI_API_KEY"):
    key = dotenv_values(AGENT_DIR.parent / ".env.local").get("SIMLI_API_KEY")
    if key:
        os.environ["SIMLI_API_KEY"] = key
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
            if path == "turns" and response.status == 409:
                # A pause may overtake a queued turn. Never replay it on resume.
                return {"saved": False}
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

    async def llm_node(self, chat_ctx, tools, model_settings):
        # Inspect the complete short question before it reaches speech or captions.
        parts = []
        async for chunk in Agent.default.llm_node(
            self, chat_ctx, tools, model_settings
        ):
            if isinstance(chunk, str):
                parts.append(chunk)
            elif (
                isinstance(chunk, llm.ChatChunk) and chunk.delta and chunk.delta.content
            ):
                parts.append(chunk.delta.content)
        if self.interview.running:
            self.interview.pending = safe_question("".join(parts), self.interview)
            yield self.interview.pending

    async def on_user_turn_completed(self, turn_ctx, new_message):
        if not self.interview.running or not self.interview.remaining:
            raise StopResponse()
        turn_ctx.truncate(max_items=16)
        turn_ctx.add_message(
            role="system",
            content=self.interview.guidance(new_message.text_content or ""),
        )


def voice(vad, profile, avatar_allowed):
    no_retry = APIConnectOptions(max_retry=0, timeout=15)
    return AgentSession(
        vad=vad,
        stt=gnani.STT(
            model="prisma-v3.0",
            language=["en-IN", "hi-IN"],
            format="codemix",
            use_streaming=True,
        ),
        llm=openai.responses.LLM(
            model="gpt-6-luna",
            service_tier="priority",
            reasoning=Reasoning(effort="low"),
            store=False,
        ),
        tts=gnani.TTS(
            model="timbre-v3.0",
            language="auto",
            voice=profile.voice,
            synthesize_method="websocket",
        ),
        turn_handling={
            "turn_detection": "vad",
            "endpointing": {"min_delay": 0.6, "max_delay": 2.5},
            "interruption": {
                "enabled": True,
                "mode": "vad",
                "min_duration": 0.45,
                "resume_false_interruption": not avatar_allowed,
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
    allowed = claim.get("avatarAllowed", False) and bool(os.getenv("SIMLI_API_KEY"))
    # Pre-video attempts consented to the original Shivani interviewer.
    profile = PROFILES[
        claim["interviewer"] if claim["setup"].get("policy") == "voice-v2" else "zahra"
    ]
    session = voice(ctx.proc.userdata["vad"], profile, allowed)
    captions = Captions(room, claim["participant"])
    queue = asyncio.Queue(maxsize=32)
    closed = asyncio.Event()
    session.on("close", lambda _: closed.set())

    @session.on("user_input_transcribed")
    def transcribed(ev):
        if interview.running and ev.is_final:
            captions.emit({"speaker": "candidate", "content": ev.transcript[:2000]})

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
                captions.emit(
                    {
                        "turn": {
                            k: turn[k]
                            for k in (
                                "id",
                                "speaker",
                                "content",
                                "complete",
                                "start",
                                "end",
                            )
                        }
                    }
                )

    def silence():
        if interview.running:
            interview.running = False
            session.input.set_audio_enabled(False)
            if not closed.is_set():
                session.clear_user_turn()
                session.interrupt(force=True)

    @room.on("participant_disconnected")
    def left(participant):
        if participant.identity == claim["participant"]:
            silence()

    session.input.set_audio_enabled(False)
    await session.start(
        room=room,
        agent=Interviewer(interview, claim["turns"]),
        room_options=room_io.RoomOptions(
            participant_identity=claim["participant"],
            text_input=False,
            text_output=False,
            video_input=False,
            close_on_disconnect=False,
        ),
        record=False,
    )
    session.input.set_audio_enabled(False)
    direct = session.output.audio
    avatar = InterviewAvatar(ctx, claim) if allowed else None
    sync = None
    tasks = [
        asyncio.create_task(captions.send()),
        asyncio.create_task(save(control, queue)),
        asyncio.create_task(background(control, interview)),
    ]
    try:
        sink = None
        state = claim
        if avatar:
            connect = asyncio.create_task(start_avatar(avatar, session, control.http))
            tasks.append(connect)
            while not connect.done():
                state = await control.post("heartbeat", {"output": "pending"})
                if state["state"] == "finished" or closed.is_set():
                    return
                if not state["avatarAllowed"]:
                    break
                await asyncio.wait([connect], timeout=2)
            if not connect.done():
                connect.cancel()
                await asyncio.gather(connect, return_exceptions=True)
            elif not connect.cancelled():
                sink = connect.result()
            tasks.remove(connect)
            if not sink:
                log.warning("Avatar unavailable. Continuing by voice.")
                await avatar.aclose()
                avatar = None

        def route(output):
            synchronizer = TranscriptSynchronizer(
                next_in_chain_audio=output, next_in_chain_text=captions
            )
            session.output.audio = synchronizer.audio_output
            session.output.transcription = synchronizer.text_output
            return synchronizer

        sync = route(sink or direct)
        while room.isconnected() and not closed.is_set():
            for task in tasks:
                if task.done():
                    task.result()
            if avatar and (not avatar.connected() or not state["avatarAllowed"]):
                silence()
                await sync.aclose()
                await avatar.aclose()
                avatar = None
                sync = route(direct)
                log.info("Switched interviewer to voice.")
            state = await control.post(
                "heartbeat", {"output": "avatar" if avatar else "voice"}
            )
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
                if interview.pending:
                    # A cut-off avatar may have played only part of this question.
                    session.say(interview.pending)
                else:
                    action = interview.guidance()
                    if not interview.had_turns:
                        action = (
                            "Introduce yourself once as Chakra, the AI interviewer. "
                            + action
                        )
                    session.generate_reply(instructions=action)
                interview.had_turns = True
            elif state.get("repeat") != interview.repeat:
                interview.repeat = state.get("repeat")
                if interview.question:
                    session.interrupt(force=True)
                    interview.pending = safe_question(interview.question, interview)
                    session.say(interview.pending)
            await asyncio.sleep(min(1.5, interview.remaining))
            if interview.remaining <= 0:
                silence()
                await control.post("finish")
                break
    finally:
        silence()
        try:
            await asyncio.wait_for(queue.join(), timeout=2)
        except TimeoutError:
            log.warning("Turn queue did not drain before shutdown.")
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        if sync:
            await sync.aclose()
        if avatar:
            await avatar.aclose()
        await session.aclose()


@server.rtc_session(agent_name=os.environ.get("CHAKRA_AGENT_NAME") or "chakra")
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
