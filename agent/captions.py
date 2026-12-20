"""Private live captions. Persisted turns remain the source of truth."""

import asyncio
import json

from livekit.agents.voice import io
from livekit.rtc.participant import PublishDataError


class Captions(io.TextOutput):
    def __init__(self, room, candidate):
        super().__init__(label="Chakra captions", next_in_chain=None)
        self.room = room
        self.candidate = candidate
        self.text = ""
        self.outbox = asyncio.Queue(maxsize=64)

    def emit(self, data):
        if self.outbox.full():
            self.outbox.get_nowait()
        self.outbox.put_nowait(data)

    async def capture_text(self, text):
        self.text += str(text)
        self.emit({"speaker": "interviewer", "content": self.text[:2000]})

    def flush(self):
        self.text = ""

    async def send(self):
        while True:
            data = await self.outbox.get()
            packet = json.dumps(data, ensure_ascii=False).encode()
            if len(packet) > 14000:
                continue
            try:
                async with asyncio.timeout(1):
                    await self.room.local_participant.publish_data(
                        packet,
                        topic="chakra.caption",
                        reliable=True,
                        destination_identities=[self.candidate],
                    )
            except (TimeoutError, RuntimeError, ConnectionError, PublishDataError):
                # The browser reconciles missing messages on its next HTTP poll.
                continue
