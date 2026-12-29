"""RFC 9457 problem+json errors for every module (W2-1).

`install_error_handlers(app)` is called once in app/main.py. After that:
- `raise HTTPException(409, detail="in-use")`: a detail that is a known problem code becomes the code.
- `raise HTTPException(409, detail={"code": "paper-missing", "detail": "No live paper"})`: explicit code + text.
- `raise HTTPException(404, detail="no such batch")`: plain text; the code comes from the status.
- `raise ProblemError(422, "validation-failed", "Bad rows", errors=[{"field": "rows[3]", "message": "..."}])`.
Request validation errors become 422 validation-failed with errors[]. Anything else becomes 500 internal with a
trace_id that is also logged, so the reply never carries a stack trace.
"""

from __future__ import annotations

import logging
import uuid
from collections.abc import Mapping, Sequence
from typing import Any

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

log = logging.getLogger(__name__)

PROBLEM_BASE = "https://skillsense.local/problems/"
MEDIA_TYPE = "application/problem+json"

# Problem catalogue from docs/api/openapi.yaml components.schemas.Problem.
CODES: dict[str, tuple[int, str]] = {
    "bad-request": (400, "Bad request"),
    "idempotency-key-missing": (400, "Idempotency-Key header missing"),
    "unauthorized": (401, "Unauthorized"),
    "forbidden": (403, "Forbidden"),
    "not-found": (404, "Not found"),
    "conflict": (409, "Conflict"),
    "document-locked": (409, "Document is in review"),
    "paper-missing": (409, "Paper missing"),
    "topics-not-taught": (409, "Topics not taught"),
    "session-closed": (409, "Exam session closed"),
    "attempt-time-up": (409, "Attempt time is up"),
    "attempt-submitted": (409, "Attempt already submitted"),
    "batch-not-editable": (409, "Batch not editable"),
    "tests-remaining": (409, "Tests remaining"),
    "seats-occupied": (409, "Seats occupied"),
    "request-waiting": (409, "Request waiting"),
    "in-use": (409, "In use"),
    "etag-mismatch": (412, "ETag mismatch"),
    "validation-failed": (422, "Validation failed"),
    "idempotency-key-reuse": (422, "Idempotency-Key reused"),
    "rate-limited": (429, "Too many requests"),
    "internal": (500, "Internal error"),
    "not-ready": (503, "Not ready"),
}
_BY_STATUS: dict[int, str] = {
    400: "bad-request",
    401: "unauthorized",
    403: "forbidden",
    404: "not-found",
    405: "bad-request",
    409: "conflict",
    412: "etag-mismatch",
    413: "validation-failed",
    415: "validation-failed",
    422: "validation-failed",
    429: "rate-limited",
    503: "not-ready",
}


class ProblemError(Exception):
    """Raise from a handler or service to answer with one problem+json body."""

    def __init__(
        self,
        status: int,
        code: str,
        detail: str | None = None,
        *,
        errors: Sequence[Mapping[str, str]] | None = None,
        headers: Mapping[str, str] | None = None,
    ) -> None:
        super().__init__(detail or code)
        self.status = status
        self.code = code
        self.detail = detail
        self.errors = [dict(e) for e in errors] if errors else None
        self.headers = dict(headers) if headers else None


def problem_body(
    status: int,
    code: str,
    detail: str | None = None,
    *,
    instance: str | None = None,
    errors: list[dict[str, str]] | None = None,
    trace_id: str | None = None,
) -> dict[str, Any]:
    title = CODES.get(code, (status, "Error"))[1]
    body: dict[str, Any] = {"type": PROBLEM_BASE + code, "title": title, "status": status, "code": code}
    if detail:
        body["detail"] = detail
    if instance:
        body["instance"] = instance
    if errors:
        body["errors"] = errors
    if trace_id:
        body["trace_id"] = trace_id
    return body


def problem_response(
    status: int,
    code: str,
    detail: str | None = None,
    *,
    request: Request | None = None,
    errors: list[dict[str, str]] | None = None,
    headers: Mapping[str, str] | None = None,
    trace_id: str | None = None,
) -> JSONResponse:
    instance = request.url.path if request is not None else None
    body = problem_body(status, code, detail, instance=instance, errors=errors, trace_id=trace_id)
    return JSONResponse(body, status_code=status, media_type=MEDIA_TYPE, headers=dict(headers) if headers else None)


def _from_http_exception(request: Request, exc: StarletteHTTPException) -> JSONResponse:
    status = exc.status_code
    code = _BY_STATUS.get(status, "internal" if status >= 500 else "bad-request")
    detail: str | None = None
    raw = exc.detail
    if isinstance(raw, Mapping):
        code = str(raw.get("code", code))
        detail = str(raw["detail"]) if raw.get("detail") is not None else None
    elif isinstance(raw, str):
        if raw in CODES:
            code = raw
        else:
            detail = raw
    headers = getattr(exc, "headers", None)
    return problem_response(status, code, detail, request=request, headers=headers)


def _field(loc: Sequence[Any]) -> str:
    parts = [str(p) for p in loc if p not in ("body",)]
    return ".".join(parts) or "body"


_UUID_ERRORS = frozenset({"uuid_parsing", "uuid_type", "uuid_version"})


def _entity(loc: Sequence[Any]) -> str:
    """Record name of an id field: `journey.results_workflow_id` -> workflow, `category_ids[2]` -> category."""
    name = next((str(p) for p in reversed(loc) if not isinstance(p, int)), "")
    for suffix in ("_ids", "_id"):
        if name.endswith(suffix):
            name = name[: -len(suffix)]
            break
    name = name.removeprefix("results_").removeprefix("batch_")
    return name.replace("_", " ") or "record"


def _message(e: Mapping[str, Any]) -> str:
    """A person-readable line for one validation error. An id that is not a uuid names the record and what to do,
    instead of pydantic's \"Input should be a valid UUID, invalid character ...\"."""
    if e.get("type") in _UUID_ERRORS:
        what = _entity(e.get("loc", ()))
        got = e.get("input")
        shown = f" '{str(got)[:60]}'" if got not in (None, "") else ""
        return f"The {what}{shown} is not a record on the server. Create the {what} first, or pick an existing one."
    return str(e.get("msg", "invalid"))


def install_error_handlers(app: FastAPI) -> None:
    """Register the problem+json handlers on `app`. Call once, before the app serves."""

    async def on_problem(request: Request, exc: Exception) -> JSONResponse:
        if not isinstance(exc, ProblemError):  # registered for ProblemError only; narrows the type
            raise exc
        return problem_response(
            exc.status, exc.code, exc.detail, request=request, errors=exc.errors, headers=exc.headers
        )

    async def on_http(request: Request, exc: Exception) -> JSONResponse:
        if not isinstance(exc, StarletteHTTPException):
            raise exc
        return _from_http_exception(request, exc)

    async def on_validation(request: Request, exc: Exception) -> JSONResponse:
        if not isinstance(exc, RequestValidationError):
            raise exc
        raw = list(exc.errors())
        errors = [{"field": _field(e.get("loc", ())), "message": _message(e)} for e in raw]
        unknown_id = any(e.get("type") in _UUID_ERRORS for e in raw)
        detail = "Unknown record" if unknown_id else "Request failed validation"
        return problem_response(422, "validation-failed", detail, request=request, errors=errors)

    async def on_unhandled(request: Request, exc: Exception) -> JSONResponse:
        trace_id = uuid.uuid4().hex
        log.exception("unhandled error trace_id=%s path=%s", trace_id, request.url.path)
        return problem_response(500, "internal", "Unexpected server error", request=request, trace_id=trace_id)

    app.add_exception_handler(ProblemError, on_problem)
    app.add_exception_handler(StarletteHTTPException, on_http)
    app.add_exception_handler(HTTPException, on_http)
    app.add_exception_handler(RequestValidationError, on_validation)
    app.add_exception_handler(Exception, on_unhandled)
