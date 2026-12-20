"""Telemetry probes are private and isolated from interview data."""

import asyncio
from unittest.mock import Mock

from fastapi.testclient import TestClient
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import SimpleSpanProcessor
from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter

import observability
from main import app


def test_only_authenticated_worker_can_link_a_probe(monkeypatch):
    sink = InMemorySpanExporter()
    provider = TracerProvider()
    provider.add_span_processor(SimpleSpanProcessor(sink))
    checks = Mock()
    monkeypatch.setenv("CHAKRA_WORKER_SECRET", "probe-only")
    monkeypatch.setattr(observability, "tracer", provider.get_tracer("test"))
    monkeypatch.setattr(observability, "checks", checks)
    headers = {"traceparent": "00-" + "a" * 32 + "-" + "b" * 16 + "-01"}
    with TestClient(app) as client:
        path = "/internal/telemetry/check"
        assert client.post(path, headers=headers).status_code == 403
        checks.add.assert_not_called()
        headers["authorization"] = "Bearer probe-only"
        assert client.post(path, headers=headers).status_code == 200
        checks.add.assert_called_once_with(1)
        assert client.get("/api/health", headers=headers).status_code == 200
    denied, accepted, public = sink.get_finished_spans()
    assert denied.parent is None and public.parent is None
    assert accepted.context.trace_id == int("a" * 32, 16)
    assert accepted.parent.span_id == int("b" * 16, 16)
    assert accepted.attributes == {"http.route": path, "http.response.status_code": 200}
    provider.shutdown()


def test_flush_runs_after_response_even_if_collector_fails(monkeypatch, caplog):
    sent = []
    failed = Mock()
    failed.force_flush.side_effect = RuntimeError("private error")
    healthy = Mock()
    monkeypatch.setattr(observability, "traces", failed)
    monkeypatch.setattr(observability, "meters", healthy)
    observability.metrics_changed.set()

    async def respond(scope, receive, send):
        if not sent:
            healthy.force_flush.assert_not_called()
        send("ok")

    asyncio.run(
        observability.FlushAfterRequest(respond)({"type": "http"}, None, sent.append)
    )
    # Subsequent heartbeat has spans but no changed counters.
    asyncio.run(
        observability.FlushAfterRequest(respond)({"type": "http"}, None, sent.append)
    )
    assert sent == ["ok", "ok"]
    assert failed.force_flush.call_count == 2
    healthy.force_flush.assert_called_once()
    assert "Telemetry flush failed" in caplog.text
    assert "private error" not in caplog.text


def test_kill_switch_prevents_export(monkeypatch):
    monkeypatch.setenv("OTEL_EXPORTER_OTLP_ENDPOINT", "https://example.invalid")
    monkeypatch.setenv("OTEL_SDK_DISABLED", "true")
    assert isinstance(observability.configure(), observability.trace.NoOpTracer)


def test_only_chakra_metrics_and_expected_dimensions_are_exported(monkeypatch):
    from opentelemetry.exporter.otlp.proto.http.metric_exporter import (
        OTLPMetricExporter,
    )
    from opentelemetry.sdk.metrics.export import MetricExportResult

    captured = {}

    def collect(_self, data, **kwargs):
        for resource in data.resource_metrics:
            for scope in resource.scope_metrics:
                for metric in scope.metrics:
                    captured[metric.name] = dict(metric.data.data_points[0].attributes)
        return MetricExportResult.SUCCESS

    monkeypatch.setenv("OTEL_EXPORTER_OTLP_ENDPOINT", "http://127.0.0.1:1")
    monkeypatch.setenv("OTEL_SDK_DISABLED", "false")
    monkeypatch.setenv("VERCEL", "1")
    monkeypatch.setattr(observability, "traces", None)
    monkeypatch.setattr(observability, "meters", None)
    monkeypatch.setattr(observability.metrics, "set_meter_provider", Mock())
    monkeypatch.setattr(OTLPMetricExporter, "export", collect)
    observability.configure()
    try:
        meter = observability.meters.get_meter("test")
        meter.create_counter("http.server.active_requests").add(1)
        meter.create_histogram("chakra.voice.latency").record(
            200, {"stage": "tts", "candidate": "private"}
        )
        meter.create_counter("chakra.voice.events").add(
            1, {"event": "reconnect", "room": "private"}
        )
        observability.meters.force_flush()
        assert captured == {
            "chakra.voice.latency": {"stage": "tts"},
            "chakra.voice.events": {"event": "reconnect"},
        }
    finally:
        observability.meters.shutdown()
        observability.traces.shutdown()
