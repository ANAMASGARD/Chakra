"""Worker registration uses no interview session or provider calls."""

import os
import unittest
from unittest.mock import AsyncMock, Mock, patch

from aiohttp import web
from aiohttp.test_utils import TestServer
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import SimpleSpanProcessor
from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter

import voice_trace


class Registration(unittest.IsolatedAsyncioTestCase):
    async def test_trace_headers_and_redirect_refusal(self):
        seen = []

        async def endpoint(request):
            seen.append(request.headers)
            raise web.HTTPTemporaryRedirect("/redirected")

        app = web.Application()
        app.router.add_post("/internal/telemetry/check", endpoint)
        app.router.add_post("/redirected", endpoint)
        provider = TracerProvider()
        sink = InMemorySpanExporter()
        provider.add_span_processor(SimpleSpanProcessor(sink))
        async with TestServer(app) as server:
            env = {
                "CHAKRA_INTERNAL_API_URL": str(server.make_url("/")),
                "CHAKRA_WORKER_SECRET": "test-worker",
                "CHAKRA_OTLP_AUTHORIZATION": "Basic private",
            }
            with (
                patch.dict(os.environ, env),
                patch.object(voice_trace, "provider", return_value=provider),
                patch.object(voice_trace, "flush", new_callable=AsyncMock) as flush,
                self.assertLogs("chakra", level="WARNING"),
            ):
                await voice_trace.check()
                flush.assert_awaited_once()
        self.assertEqual(len(seen), 1)
        self.assertEqual(seen[0]["Authorization"], "Bearer test-worker")
        (span,) = sink.get_finished_spans()
        self.assertIn(f"{span.context.trace_id:032x}", seen[0]["traceparent"])
        self.assertEqual(span.attributes, {"http.response.status_code": 307})
        self.assertFalse(span.status.is_ok)
        provider.shutdown()

    async def test_disabled_does_not_create_exporter(self):
        with (
            patch.dict(
                os.environ,
                {
                    "OTEL_SDK_DISABLED": "true",
                    "OTEL_EXPORTER_OTLP_ENDPOINT": "https://example.invalid",
                },
            ),
            patch.object(voice_trace, "provider", new_callable=Mock) as provider,
        ):
            self.assertFalse(voice_trace.enabled())
            await voice_trace.flush()
            provider.assert_not_called()
