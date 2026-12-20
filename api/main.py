import hmac
import os

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from opentelemetry.trace import StatusCode

import attempts
import interviews
import invitations
import materials
import observability
import processing
import recordings
import reports
from security import worker_authorized

# Configure after the local environment has been loaded by database.py.
observability.tracer = observability.configure()
app = FastAPI(title="Chakra API")
for router in (
    interviews.router,
    invitations.router,
    materials.router,
    attempts.router,
    attempts.public,
    reports.router,
    recordings.router,
):
    app.include_router(router, prefix="/api/v1")


app.include_router(attempts.internal)
app.include_router(recordings.hooks)


@app.exception_handler(RequestValidationError)
async def invalid(request, exc):
    parts = exc.errors()[0]["loc"]
    field = " ".join(
        str(item + 1) if isinstance(item, int) else str(item)
        for item in parts
        if item not in ("body", "interview")
    )
    return JSONResponse(
        {"detail": f"Check {field or 'your input'} and try again."}, status_code=422
    )


@app.middleware("http")
async def private(request: Request, call_next):
    if (
        request.method not in ("GET", "HEAD")
        and (origin := request.headers.get("origin"))
        and origin not in os.getenv("WEB_ORIGIN", "").split(",")
    ):
        return JSONResponse({"detail": "Invalid request origin."}, status_code=403)
    with observability.request_span(request) as span:
        response = await call_next(request)
        span.set_attribute("http.response.status_code", response.status_code)
        if response.status_code >= 500:
            span.set_status(StatusCode.ERROR)
    response.headers["Cache-Control"] = "private, no-store"
    return response


if os.getenv("VERCEL") and observability.traces:
    app.add_middleware(observability.FlushAfterRequest)


@app.post("/internal/telemetry/check", include_in_schema=False)
def telemetry_check(request: Request):
    if not worker_authorized(request):
        raise HTTPException(403)
    observability.checks.add(1)
    observability.metrics_changed.set()
    return {"status": "ok"}


@app.get("/api/health")
def health():
    return {"status": "ok"}


@app.get("/internal/maintenance")
def maintenance(request: Request):
    secret = os.getenv("CRON_SECRET")
    if not secret or not hmac.compare_digest(
        request.headers.get("authorization", ""), "Bearer " + secret
    ):
        raise HTTPException(403)
    attempts.maintain()
    processing.cleanup()
    processing.drain()
    return {"status": "ok"}
