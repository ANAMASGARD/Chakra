"""A private tracer avoids exporting SDK prompts, logs and transcript attributes."""

import os
from functools import lru_cache

from opentelemetry import trace
from opentelemetry.context import Context
from opentelemetry.trace.propagation.tracecontext import TraceContextTextMapPropagator

propagation = TraceContextTextMapPropagator()


@lru_cache
def provider():
    if (
        not os.getenv("OTEL_EXPORTER_OTLP_ENDPOINT")
        or os.getenv("OTEL_SDK_DISABLED", "").lower() == "true"
    ):
        return trace.NoOpTracerProvider()
    from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
    from opentelemetry.sdk.resources import Resource
    from opentelemetry.sdk.trace import TracerProvider
    from opentelemetry.sdk.trace.export import BatchSpanProcessor

    traces = TracerProvider(resource=Resource({"service.name": "chakra-agent"}))
    traces.add_span_processor(BatchSpanProcessor(OTLPSpanExporter()))
    return traces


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
