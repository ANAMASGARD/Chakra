"""Opt-in OTLP/HTTP. Explicit attributes keep URLs, payloads and exceptions private."""

import os
from contextlib import contextmanager

from opentelemetry import metrics, trace
from opentelemetry.context import Context
from opentelemetry.trace.propagation.tracecontext import TraceContextTextMapPropagator

propagation = TraceContextTextMapPropagator()


def configure():
    if (
        not os.getenv("OTEL_EXPORTER_OTLP_ENDPOINT")
        or os.getenv("OTEL_SDK_DISABLED", "").lower() == "true"
    ):
        return trace.NoOpTracer()
    from opentelemetry.exporter.otlp.proto.http.metric_exporter import (
        OTLPMetricExporter,
    )
    from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
    from opentelemetry.sdk.metrics import MeterProvider
    from opentelemetry.sdk.metrics.export import PeriodicExportingMetricReader
    from opentelemetry.sdk.metrics.view import ExplicitBucketHistogramAggregation, View
    from opentelemetry.sdk.resources import Resource
    from opentelemetry.sdk.trace import TracerProvider
    from opentelemetry.sdk.trace.export import BatchSpanProcessor

    resource = Resource({"service.name": "chakra-api"})
    provider = TracerProvider(resource=resource)
    provider.add_span_processor(BatchSpanProcessor(OTLPSpanExporter()))
    reader = PeriodicExportingMetricReader(OTLPMetricExporter())
    latency = View(
        instrument_name="chakra.voice.latency",
        aggregation=ExplicitBucketHistogramAggregation(
            [
                50,
                100,
                200,
                350,
                500,
                750,
                1000,
                1250,
                1500,
                2000,
                3000,
                5000,
                10000,
                30000,
                60000,
            ]
        ),
    )
    metrics.set_meter_provider(
        MeterProvider(resource=resource, metric_readers=[reader], views=[latency])
    )
    return provider.get_tracer("chakra.api")


tracer = trace.NoOpTracer()


def traceparent():
    carrier = {}
    propagation.inject(carrier)
    return carrier.get("traceparent")


@contextmanager
def span(name, parent=None, *, kind=trace.SpanKind.INTERNAL):
    ctx = (
        propagation.extract({"traceparent": parent}, context=Context())
        if parent
        else None
    )
    with tracer.start_as_current_span(
        name,
        kind=kind,
        context=ctx,
        record_exception=False,
        set_status_on_exception=False,
    ) as current:
        try:
            yield current
        except Exception:
            current.set_status(trace.StatusCode.ERROR)
            raise


@contextmanager
def request_span(request):
    # Accept worker context only on the authenticated control plane. Never
    # include literal paths, UUIDs, transcript text, headers or client details.
    parent = (
        request.headers.get("traceparent")
        if request.url.path.startswith("/internal/attempts/")
        else None
    )
    with span("http.request", parent, kind=trace.SpanKind.SERVER) as current:
        yield current
        route = getattr(request.scope.get("route"), "path", "unmatched")
        current.update_name(f"{request.method} {route}")
        current.set_attribute("http.route", route)
