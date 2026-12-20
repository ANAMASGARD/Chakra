"""A private tracer avoids exporting SDK prompts, logs and transcript attributes."""

import asyncio
import logging
import os
from functools import lru_cache

import aiohttp
from opentelemetry import trace
from opentelemetry.context import Context
from opentelemetry.trace.propagation.tracecontext import TraceContextTextMapPropagator

propagation = TraceContextTextMapPropagator()
log = logging.getLogger("chakra")


def enabled():
    return bool(os.getenv("OTEL_EXPORTER_OTLP_ENDPOINT")) and (
        os.getenv("OTEL_SDK_DISABLED", "").lower() != "true"
    )


@lru_cache
def provider():
    if not enabled():
        return trace.NoOpTracerProvider()
    from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
    from opentelemetry.sdk.resources import Resource
    from opentelemetry.sdk.trace import TracerProvider
    from opentelemetry.sdk.trace.export import BatchSpanProcessor

    class Traces(OTLPSpanExporter):
        def export(self, spans):
            result = super().export(spans)
            for item in spans:
                if item.name == "worker.registered":
                    log.info(
                        "OTLP worker trace %032x %s", item.context.trace_id, result.name
                    )
            return result

    # Keep Grafana authorization private to this exporter. LiveKit also uses OTLP.
    auth = os.getenv("CHAKRA_OTLP_AUTHORIZATION")
    headers = {"Authorization": auth} if auth else None
    traces = TracerProvider(resource=Resource({"service.name": "chakra-agent"}))
    traces.add_span_processor(BatchSpanProcessor(Traces(timeout=2, headers=headers)))
    return traces


async def flush():
    if enabled():
        try:
            await asyncio.to_thread(provider().force_flush, timeout_millis=2500)
        except (TimeoutError, RuntimeError, OSError):
            log.warning("Telemetry flush failed")


async def check():
    """One authenticated registration probe, separate from interview statistics."""
    try:
        url = (
            os.environ["CHAKRA_INTERNAL_API_URL"].rstrip("/")
            + "/internal/telemetry/check"
        )
        headers = {"Authorization": "Bearer " + os.environ["CHAKRA_WORKER_SECRET"]}
        with span("worker.registered", None, client=True) as current:
            propagation.inject(headers)
            async with (
                aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=8)) as http,
                http.post(url, headers=headers, allow_redirects=False) as response,
            ):
                current.set_attribute("http.response.status_code", response.status)
                if response.status != 200:
                    current.set_status(trace.StatusCode.ERROR)
                    log.warning("Telemetry probe rejected")
    except (KeyError, ValueError, aiohttp.ClientError, TimeoutError, OSError):
        log.warning("Telemetry probe unavailable")
    finally:
        await flush()


def context(parent):
    return (
        propagation.extract({"traceparent": parent}, context=Context())
        if parent
        else Context()
    )


def duration(name, parent, started):
    provider().get_tracer("chakra.worker").start_span(
        name, context=context(parent), start_time=started
    ).end()


def span(name, parent, *, client=False):
    return (
        provider()
        .get_tracer("chakra.worker")
        .start_as_current_span(
            name,
            context=context(parent),
            record_exception=False,
            set_status_on_exception=False,
            kind=trace.SpanKind.CLIENT if client else trace.SpanKind.INTERNAL,
        )
    )
