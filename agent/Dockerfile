FROM ghcr.io/astral-sh/uv:python3.12-bookworm-slim
ENV PYTHONUNBUFFERED=1 UV_COMPILE_BYTECODE=1
WORKDIR /app
RUN useradd -m -d /home/chakra -u 10001 chakra && chown chakra /app
USER chakra
COPY --chown=chakra pyproject.toml uv.lock ./
RUN uv sync --locked --no-dev && uv run --locked --no-dev python -m livekit.agents download-files
COPY --chown=chakra agent.py interviewer.py avatar.py captions.py voice_trace.py ./
CMD [".venv/bin/python", "agent.py", "start"]
