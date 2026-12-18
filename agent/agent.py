from dotenv import load_dotenv
from livekit.agents import Agent, AgentServer, AgentSession, JobContext, cli
from livekit.plugins import gnani, openai, silero
from openai.types import Reasoning

load_dotenv(".env.local")

server = AgentServer()


@server.rtc_session(agent_name="chakra")
async def entrypoint(ctx: JobContext):
    session = AgentSession(
        vad=silero.VAD.load(),
        stt=gnani.STT(
            model="prisma-v3.0",
            language="en-IN",
        ),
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
        ),
    )

    await session.start(
        room=ctx.room,
        agent=Agent(
            instructions="You are a test AI assistant. Keep replies short."
        ),
        record=False,
    )


if __name__ == "__main__":
    cli.run_app(server)
