"""Opt-in OTLP/HTTP. Explicit attributes keep URLs, payloads and exceptions private."""

import asyncio
import logging
import math
import os
from contextlib import contextmanager
from threading import Event
from uuid import uuid4

from opentelemetry import metrics, trace
from opentelemetry.context import Context
from opentelemetry.trace.propagation.tracecontext import TraceContextTextMapPropagator

from security import worker_authorized

propagation = TraceContextTextMapPropagator()
# A poll should not resend every cumulative histogram from a warm process.
metrics_changed = Event()
traces = meters = None
operations = metrics.get_meter("chakra.voice").create_counter("chakra.voice.operations")
checks = metrics.get_meter("chakra.health").create_counter("chakra.telemetry.checks")


def operation(outcome):
    operations.add(1, {"outcome": outcome})
    metrics_changed.set()


class FlushAfterRequest:
    """Finish short serverless exports after the response and its background tasks."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        try:
            await self.app(scope, receive, send)
        finally:
            if scope["type"] == "http":
                pending = [asyncio.to_thread(flush, traces)]
                if metrics_changed.is_set():
                    metrics_changed.clear()
                    pending.append(asyncio.to_thread(flush, meters))
                await asyncio.gather(*pending)


def flush(provider):
    try:
        provider.force_flush(timeout_millis=2500)
    except Exception:  # noqa: BLE001 -- MeterProvider aggregates errors as Exception.
        logging.getLogger(__name__).warning("Telemetry flush failed")


def configure():
    global traces, meters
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
    from opentelemetry.sdk.metrics.view import (
        DropAggregation,
        ExplicitBucketHistogramAggregation,
        View,
    )
    from opentelemetry.sdk.resources import Resource
    from opentelemetry.sdk.trace import TracerProvider
    from opentelemetry.sdk.trace.export import BatchSpanProcessor

    class Traces(OTLPSpanExporter):
        def export(self, spans):
            result = super().export(spans)
            for item in spans:
                if (
                    item.name == "POST /internal/telemetry/check"
                    and item.attributes.get("http.response.status_code") == 200
                ):
                    print(
                        f"OTLP API trace {item.context.trace_id:032x} {result.name}",
                        flush=True,
                    )
            return result

    class Metrics(OTLPMetricExporter):
        reported = False

        def export(self, metrics_data, **kwargs):
            result = super().export(metrics_data, **kwargs)
            if not self.reported and any(
                metric.name == "chakra.telemetry.checks"
                for resource in metrics_data.resource_metrics
                for scope in resource.scope_metrics
                for metric in scope.metrics
            ):
                print(f"OTLP API metrics {result.name}", flush=True)
                self.reported = True
            return result

    # Separate cumulative counters from concurrent serverless processes.
    resource = Resource(
        {"service.name": "chakra-api", "service.instance.id": str(uuid4())}
    )
    traces = TracerProvider(resource=resource)
    traces.add_span_processor(BatchSpanProcessor(Traces(timeout=2)))
    reader = PeriodicExportingMetricReader(
        Metrics(timeout=2),
        export_interval_millis=math.inf if os.getenv("VERCEL") else None,
    )
    latency = View(
        instrument_name="chakra.voice.latency",
        attribute_keys={"stage"},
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
    # The global meter can include automatic HTTP and library metrics. Only
    # export Chakra instruments and their bounded dimensions.
    views = [
        View(instrument_name="*", aggregation=DropAggregation()),
        latency,
        View(instrument_name="chakra.voice.events", attribute_keys={"event"}),
        View(instrument_name="chakra.voice.operations", attribute_keys={"outcome"}),
        View(instrument_name="chakra.memory.*", attribute_keys={"source", "outcome"}),
        View(instrument_name="chakra.telemetry.checks", attribute_keys=set()),
    ]
    meters = MeterProvider(resource=resource, metric_readers=[reader], views=views)
    metrics.set_meter_provider(meters)
    return traces.get_tracer("chakra.api")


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
        if (
            request.url.path.startswith("/internal/attempts/")
            or request.url.path == "/internal/telemetry/check"
        )
        and worker_authorized(request)
        else None
    )
    with span("http.request", parent, kind=trace.SpanKind.SERVER) as current:
        yield current
        route = getattr(request.scope.get("route"), "path", "unmatched")
        method = (
            request.method
            if request.method
            in {"GET", "POST", "HEAD", "PUT", "PATCH", "DELETE", "OPTIONS"}
            else "_OTHER"
        )
        current.update_name(f"{method} {route}")
        current.set_attribute("http.route", route)
