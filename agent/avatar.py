"""Two fixed Gnani voices and an optional, publish-only Simli participant."""

import asyncio
import os
from dataclasses import dataclass
from datetime import timedelta

import aiohttp
from livekit import api, rtc
from livekit.agents import room_io
from livekit.agents.voice.avatar import AvatarSession, DataStreamAudioOutput
from livekit.plugins import simli


@dataclass(frozen=True)
class Profile:
    face: str
    voice: str


PROFILES = {
    "mateo": Profile("99767950-9d68-4783-a305-9118006d3363", "Avinash"),
    "zahra": Profile("a6d08e06-038a-4b32-84ae-b02e0f0f1140", "Shivani"),
}


class InterviewAvatar(AvatarSession):
    """Use the Simli integration endpoint with a restricted LiveKit grant.

    The stock plugin creates a token that allows subscribing to candidate tracks.
    Here Simli only gets the worker's directed audio data and publishes its output.
    """

    def __init__(self, ctx, claim):
        super().__init__()
        self.ctx = ctx
        self.identity = claim["checkpoint"]["avatarIdentity"]
        self.config = simli.SimliConfig(
            api_key=os.environ["SIMLI_API_KEY"],
            face_id=PROFILES[claim["interviewer"]].face,
            max_session_length=min(3600, claim["setup"]["duration"] * 60 + 60),
            max_idle_time=300,
            streaming_width=1366,
            streaming_height=768,
            avatar_position_x=0.5,
            avatar_position_y=1.0,
        )

    @property
    def avatar_identity(self):
        return self.identity

    @property
    def provider(self):
        return "simli"

    def connected(self):
        participant = self.ctx.room.remote_participants.get(self.identity)
        if not participant:
            return False
        kinds = {p.kind for p in participant.track_publications.values() if not p.muted}
        return {rtc.TrackKind.KIND_AUDIO, rtc.TrackKind.KIND_VIDEO} <= kinds

    async def connect(self, session, http):
        room = self.ctx.room
        await super().start(session, room)
        token = await self.ctx.create_participant_token(
            kind="agent",
            identity=self.identity,
            name="Chakra AI",
            ttl=timedelta(minutes=2),
            grants=api.VideoGrants(
                room_join=True,
                room=room.name,
                can_subscribe=False,
                can_publish_sources=["microphone", "camera"],
            ),
            attributes={
                room_io.ATTRIBUTE_PUBLISH_ON_BEHALF: room.local_participant.identity
            },
        )
        async with http.post(
            "https://api.simli.ai/compose/token",
            json=self.config.create_json(),
            headers={"x-simli-api-key": self.config.api_key},
            allow_redirects=False,
        ) as response:
            response.raise_for_status()
            secret = (await response.json())["session_token"]
        async with http.post(
            "https://api.simli.ai/integrations/livekit/agents",
            json={
                "session_token": secret,
                "livekit_token": token,
                "livekit_url": os.environ["LIVEKIT_URL"],
            },
            allow_redirects=False,
        ) as response:
            response.raise_for_status()
        await self.wait_for_join()
        while not self.connected():
            await asyncio.sleep(0.1)
        return DataStreamAudioOutput(
            room=room, destination_identity=self.identity, sample_rate=16000
        )


async def start_avatar(avatar, session, http):
    try:
        async with asyncio.timeout(22):
            return await avatar.connect(session, http)
    except (TimeoutError, aiohttp.ClientError, KeyError, ValueError, RuntimeError):
        # The caller retires the participant before enabling direct voice.
        return None
