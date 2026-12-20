# Verify Chakra telemetry in Grafana Cloud

Treat a green setup wizard as a connection check. [Grafana documents that a successful connection test can still yield no traces](https://grafana.com/docs/grafana/latest/datasources/tempo/troubleshooting/). Even [OTLP/HTTP 200 can mean partial acceptance](https://opentelemetry.io/docs/specs/otlp/). Verify the specific trace in Tempo and the metric in Prometheus separately. Use a fresh registration trace to check connected services. This check requires no model, microphone or paid room.

## Registration check without an interview

1. Note the UTC time of [worker registration](../../agent/agent.py#L57-L61). With export enabled, the [worker](../../agent/voice_trace.py#L32-L79) sends one authenticated request to [FastAPI](../../api/main.py#L72-L78). Match the 32-digit hexadecimal trace ID in `OTLP worker trace` and [`OTLP API trace`](../../api/observability.py#L77-L105). Check both exporter results and the API’s first `OTLP API metrics` result for `SUCCESS`.
2. In the same stack, open [Explore → Tempo → TraceQL](https://grafana.com/docs/grafana/latest/datasources/tempo/query-editor/traceql-editor/), paste the bare ID and run the query. Verify that `worker.registered` (`chakra-agent`) is the parent of `POST /internal/telemetry/check` (`chakra-api`) and both show `http.response.status_code = 200`. Only [authenticated requests can propagate that parent](../../api/test_observability.py#L15-L37). Without the ID, narrow the time range to registration and [search by span and service](https://grafana.com/docs/tempo/latest/traceql/construct-traceql-queries/) with `{ resource.service.name = "chakra-agent" && span:name = "worker.registered" }`.
3. In [Explore → Prometheus → Code](https://grafana.com/docs/grafana/latest/datasources/prometheus/query-editor/), run `last_over_time(chakra_telemetry_checks_total{job="chakra-api"}[15m])` ending just after registration. Expect a positive [cumulative sample](https://prometheus.io/docs/prometheus/latest/querying/functions/). The [check counter](../../api/observability.py#L140-L150) has no trace ID label. A sample corroborates metric delivery within the window and cannot identify an individual request.

## Voice latency and recovery

For a reusable view, [import the dashboard JSON](https://grafana.com/docs/grafana/latest/visualizations/dashboards/build-dashboards/import-dashboards/) from [docs/observability/chakra-grafana.json](../observability/chakra-grafana.json) and choose the stack’s Prometheus data source. No token belongs in the JSON. The dashboard uses six panels and starts with a six-hour window. The startup check alone produces no voice samples.

For a consented test interview, query an active 15-minute window. [FastAPI](../../api/attempts.py#L366-L385) records `chakra.voice.latency` in [milliseconds](../../api/attempts.py#L30-L32) and `chakra.voice.events` by event. These queries assume [Grafana Cloud’s default name and label conversion](https://grafana.com/docs/grafana-cloud/send-data/otlp/otlp-format-considerations/) and Chakra’s [explicit histogram buckets](../../api/observability.py#L107-L140).

Run once for p95 and change `0.95` to `0.50` for p50. [Prometheus interpolates within buckets](https://prometheus.io/docs/prometheus/latest/querying/functions/#histogram_quantile). The [browser](../../web/app/invite/stage.tsx#L175-L202) samples audio levels every 50 ms and estimates the gap from the last local speech signal to remote audio. Physical loudspeaker output remains unmeasured.

```promql
histogram_quantile(0.95, sum by (le) (
  rate(chakra_voice_latency_milliseconds_bucket{job="chakra-api",stage="playback"}[15m])
))
```

Use [counter increases](https://prometheus.io/docs/prometheus/latest/querying/functions/#increase) for event trends. They can be fractional because Prometheus extrapolates across the window.

```promql
sum by (event) (
  increase(chakra_voice_events_total{job="chakra-api",event=~"interrupted|false_interruption|disconnect|reconnect"}[15m])
)
```

The [worker](../../agent/interviewer.py#L289-L323) attaches interruptions to saved turns. A [reconnect](../../web/app/invite/interview.tsx#L353-L368) can also follow a manual pause. Find the attempt in Tempo with `{ resource.service.name = "chakra-api" && span:name = "browser.reconnect" }`. Inspect [`browser.disconnect`, `browser.reconnect` and `browser.playback`](../../api/attempts.py#L462-L480), then verify [topic, transcript, unique turns and original deadline](../../AGENTS.md#interview-rules) in the resumed room. Event counts alone cannot establish successful recovery.

## Operational failures

Query `last_over_time(chakra_voice_operations_total{job="chakra-api"}[15m])` for recent cumulative samples. Group trends by `outcome`. A [dispatch failure](../../api/attempts.py#L315-L327) counts an unsuccessful launch attempt, and [start expiry](../../api/attempts.py#L396-L422) means setup timed out before the interview began. [Worker replacement](../../api/attempts.py#L609-L630) can be successful recovery. An [evaluation failure](../../api/reports.py#L66-L74) counts a failed job only if the worker still held the lease. None of these counts alone establishes the number of failed interviews.

## Missing data and privacy

- **No trace.** Recheck the [stack’s OTLP base ending in `/otlp`](https://grafana.com/docs/grafana-cloud/send-data/otlp/send-data-otlp/), [write scopes](https://grafana.com/docs/learning-hub/intro-to-agent-observability/07-add-traces-and-metrics/31-two-instance-ids/) and [service settings](../../api/README.md#grafana-cloud-free). Python’s API header uses `Authorization=Basic%20…`. The [private worker exporter](../../agent/voice_trace.py#L42-L46) takes `Basic …` with a literal space in `CHAKRA_OTLP_AUTHORIZATION`. A [403 from the probe](../../api/main.py#L72-L78) calls for checking worker authentication separately.
- **Empty graph.** [Rates need two samples per series](https://grafana.com/docs/grafana/latest/ai-tools/mcp/developer/observability-metrics-and-tracing/). [Vercel processes](../../api/observability.py#L24-L39) flush metrics on change and have [distinct instance IDs](../../api/observability.py#L100-L109). Check raw `chakra_voice_latency_milliseconds_count` and `chakra_voice_events_total` series first. [Recruiter analytics](../../api/reports.py#L179-L188) computes percentiles from stored events across that owner’s interviews, a different population from the selected Grafana window.
- **Evidence to retain.** Record the test window, trace ID and query results privately. Apply [OpenTelemetry data minimization](https://opentelemetry.io/docs/security/handling-sensitive-data/) and check [span attributes](../../api/observability.py#L184-L207) and [metric labels](../../api/test_observability.py#L74-L113) for candidate identifiers, transcripts, prompts, raw URLs and credentials before sharing any capture.
