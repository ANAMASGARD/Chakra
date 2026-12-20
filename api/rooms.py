"""Server-only LiveKit operations. One room and one dispatch per attempt."""

import asyncio
import json
import os
from datetime import timedelta

from aiohttp import ClientError
from livekit import api

import observability

PROVIDER_ERRORS = (api.TwirpError, TimeoutError, ClientError, ValueError, KeyError)


def room_name(session):
    return "chakra-" + str(session)


def identity(session):
    return "candidate-" + str(session)


def grant(session, mode):
    sources = ["microphone"]
    if mode == "screen":
        sources.append("screen_share")
    token = (
        api.AccessToken()
        .with_identity(identity(session))
        .with_ttl(timedelta(minutes=3))
        .with_grants(
            api.VideoGrants(
                room_join=True,
                room=room_name(session),
                can_publish_sources=sources,
                can_publish_data=False,
                can_update_own_metadata=False,
            )
        )
        .to_jwt()
    )
    return {"url": os.environ["LIVEKIT_URL"], "token": token}


async def call(action):
    async with asyncio.timeout(12), api.LiveKitAPI(failover=False) as lk:
        return await action(lk)


def dispatch(session, replace=False):
    # Local rehearsals can share the project without dispatching a hosted worker.
    agent_name = os.environ.get("CHAKRA_AGENT_NAME") or "chakra"

    async def ensure(lk):
        room = room_name(session)
        # A self-hosted ListDispatch can time out if no room owner exists yet.
        # Provision first so an interrupted join remains safe to retry.
        await lk.room.create_room(api.CreateRoomRequest(name=room))
        try:
            entries = await lk.agent_dispatch.list_dispatch(room)
        except api.TwirpError as exc:
            if exc.code != "not_found":
                raise
            entries = []
        for entry in entries:
            if entry.agent_name == agent_name:
                if not replace:
                    return
                await lk.agent_dispatch.delete_dispatch(entry.id, room)
        await lk.agent_dispatch.create_dispatch(
            api.CreateAgentDispatchRequest(
                room=room,
                agent_name=agent_name,
                metadata=json.dumps(
                    {
                        "attempt": str(session),
                        "traceparent": observability.traceparent(),
                    }
                ),
            )
        )

    asyncio.run(call(ensure))


def close(session):
    try:
        asyncio.run(
            call(
                lambda lk: lk.room.delete_room(
                    api.DeleteRoomRequest(room=room_name(session))
                )
            )
        )
    except api.TwirpError as exc:
        if exc.code != "not_found":
            raise
