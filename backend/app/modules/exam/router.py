"""Exam tag of docs/api/openapi.yaml (docs/api/exam-flow.md). Paths are relative to /api/v1.

Answer saves and submits need an Idempotency-Key; a replay returns the stored reply with Idempotent-Replayed: true.
"""

from __future__ import annotations

import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Header, Query, Request, status
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session

from app.auth.deps import CurrentUser, get_current_user
from app.core.db import get_session
from app.core.idempotency import REPLAY_HEADER
from app.modules.exam import schemas as sch
from app.modules.exam import service
from app.modules.org.schemas import Page

router = APIRouter(tags=["Exam"])

DB = Annotated[Session, Depends(get_session)]
User = Annotated[CurrentUser, Depends(get_current_user)]
IdemKey = Annotated[str | None, Header(alias="Idempotency-Key", max_length=64)]
ES = "/plants/{plant_id}/exam-sessions/{session_id}"
AT = ES + "/attempts/{attempt_id}"


@router.post(
    "/plants/{plant_id}/batches/{batch_id}/exam-sessions",
    response_model=sch.ExamSession,
    status_code=status.HTTP_201_CREATED,
)
def open_batch_session(
    plant_id: uuid.UUID, batch_id: uuid.UUID, body: sch.ExamSessionCreate, session: DB, user: User
) -> dict[str, Any]:
    return service.open_batch_session(session, user, plant_id, batch_id, body.share_mode, body.limit_min)


@router.post(
    "/plants/{plant_id}/assessment-runs/{run_id}/exam-sessions",
    response_model=sch.ExamSession,
    status_code=status.HTTP_201_CREATED,
)
def open_assessment_session(
    plant_id: uuid.UUID, run_id: uuid.UUID, body: sch.ExamSessionCreate, session: DB, user: User
) -> dict[str, Any]:
    return service.open_run_session(session, user, plant_id, run_id, body.share_mode, body.limit_min)


@router.get(ES, response_model=sch.ExamSession)
def get_exam_session(plant_id: uuid.UUID, session_id: uuid.UUID, session: DB, user: User) -> dict[str, Any]:
    return service.get_exam_session(session, user, plant_id, session_id)


@router.post(ES + "/close", response_model=sch.ExamSession)
def close_session(plant_id: uuid.UUID, session_id: uuid.UUID, session: DB, user: User) -> dict[str, Any]:
    return service.close_session(session, user, plant_id, session_id)


@router.get(ES + "/join-code", response_model=sch.JoinCode)
def join_code(plant_id: uuid.UUID, session_id: uuid.UUID, session: DB, user: User) -> dict[str, Any]:
    return service.join_code(session, user, plant_id, session_id)


@router.get(ES + "/attempts", response_model=Page[sch.AttemptSummary])
def list_attempts(
    plant_id: uuid.UUID,
    session_id: uuid.UUID,
    session: DB,
    user: User,
    cursor: Annotated[str | None, Query(max_length=512)] = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 200,
) -> dict[str, Any]:
    return service.list_attempts(session, user, plant_id, session_id, cursor, limit)


@router.post(
    ES + "/attempts",
    response_model=sch.Attempt,
    status_code=status.HTTP_201_CREATED,
    responses={200: {"model": sch.Attempt, "description": "Resumed: the same attempt"}},
)
def start_attempt(
    plant_id: uuid.UUID, session_id: uuid.UUID, session: DB, user: User, body: sch.AttemptStart | None = None
) -> Any:
    out = service.start_attempt(session, user, plant_id, session_id, body.employee_id if body else None)
    if out.created:
        return out.body
    return JSONResponse(sch.Attempt.model_validate(out.body).model_dump(mode="json"), status_code=status.HTTP_200_OK)


@router.get(AT, response_model=sch.Attempt)
def get_attempt(
    plant_id: uuid.UUID, session_id: uuid.UUID, attempt_id: uuid.UUID, session: DB, user: User
) -> dict[str, Any]:
    return service.get_attempt(session, user, plant_id, session_id, attempt_id)


def _reply(code: int, body: dict[str, Any], replayed: bool) -> JSONResponse:
    headers = {REPLAY_HEADER: "true"} if replayed else None
    return JSONResponse(body, status_code=code, headers=headers)


@router.put(AT + "/answers/{question_key}", response_model=sch.SavedAnswer)
def save_answer(
    plant_id: uuid.UUID,
    session_id: uuid.UUID,
    attempt_id: uuid.UUID,
    question_key: str,
    body: sch.AnswerInput,
    request: Request,
    session: DB,
    user: User,
    idempotency_key: IdemKey = None,
) -> JSONResponse:
    payload = body.model_dump(mode="json", exclude_unset=True)
    code, out, replayed = service.save_answer(
        session, user, plant_id, session_id, attempt_id, question_key, payload, idempotency_key, request.url.path
    )
    return _reply(code, out, replayed)


@router.post(AT + "/submit", response_model=sch.AttemptReceipt)
def submit_attempt(
    plant_id: uuid.UUID,
    session_id: uuid.UUID,
    attempt_id: uuid.UUID,
    request: Request,
    session: DB,
    user: User,
    idempotency_key: IdemKey = None,
    body: sch.AttemptSubmitInput | None = None,
) -> JSONResponse:
    code, out, replayed = service.submit_attempt(
        session,
        user,
        plant_id,
        session_id,
        attempt_id,
        body.reason if body else None,
        idempotency_key,
        request.url.path,
    )
    return _reply(code, out, replayed)


@router.get(AT + "/result", response_model=sch.AttemptResult)
def attempt_result(
    plant_id: uuid.UUID, session_id: uuid.UUID, attempt_id: uuid.UUID, session: DB, user: User
) -> dict[str, Any]:
    return service.attempt_result(session, user, plant_id, session_id, attempt_id)


@router.put(AT + "/answers/{question_key}/marks", response_model=sch.AttemptResult)
def set_marks(
    plant_id: uuid.UUID,
    session_id: uuid.UUID,
    attempt_id: uuid.UUID,
    question_key: str,
    body: sch.MarksInput,
    session: DB,
    user: User,
) -> dict[str, Any]:
    return service.set_marks(session, user, plant_id, session_id, attempt_id, question_key, body.marks)


@router.post("/plants/{plant_id}/exam-check-ins", response_model=sch.CheckIn)
def check_in(plant_id: uuid.UUID, body: sch.CheckInInput, session: DB, user: User) -> dict[str, Any]:
    """Issue 42: the trainee typed their employee ID (phone by code, or the evaluator's desktop).
    Never marks present."""
    return service.check_in(session, user, plant_id, body.code, body.session_id, body.emp_no)


@router.get(ES + "/check-ins/{employee_id}", response_model=sch.CheckIn)
def check_in_status(
    plant_id: uuid.UUID, session_id: uuid.UUID, employee_id: uuid.UUID, session: DB, user: User
) -> dict[str, Any]:
    return service.check_in_status(session, user, plant_id, session_id, employee_id)


@router.get(ES + "/roster", response_model=sch.Roster)
def exam_roster(plant_id: uuid.UUID, session_id: uuid.UUID, session: DB, user: User) -> dict[str, Any]:
    return service.roster(session, user, plant_id, session_id)


@router.put(ES + "/attendance", response_model=sch.Roster)
def set_exam_attendance(
    plant_id: uuid.UUID, session_id: uuid.UUID, body: sch.AttendanceInput, session: DB, user: User
) -> dict[str, Any]:
    """Issue 22/42: the evaluator's roll call (the whole present set). No auto attendance."""
    return service.set_attendance(session, user, plant_id, session_id, body.present)


@router.post(ES + "/start", response_model=sch.ExamSession)
def start_exam_session(plant_id: uuid.UUID, session_id: uuid.UUID, session: DB, user: User) -> dict[str, Any]:
    return service.start_session(session, user, plant_id, session_id)


@router.post(ES + "/sign-in-codes", response_model=sch.SignInCodes)
def issue_sign_in_codes(
    plant_id: uuid.UUID, session_id: uuid.UUID, session: DB, user: User, body: sch.SignInCodesRequest | None = None
) -> dict[str, Any]:
    """issueSignInCodes: one-time codes on the trainer's Test monitor (no SMS in the plant)."""
    return service.sign_in_codes(session, user, plant_id, session_id, body.employee_ids if body else None)
