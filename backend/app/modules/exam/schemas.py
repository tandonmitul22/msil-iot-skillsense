"""Pydantic v2 shapes of the Exam tag (docs/api/openapi.yaml). AttemptQuestion has no answer key by design."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

ShareMode = Literal["devices", "desk", "paper", "screen"]


class In(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Out(BaseModel):
    model_config = ConfigDict(extra="ignore")


class ExamSessionCreate(In):
    share_mode: ShareMode
    limit_min: int | None = Field(default=None, ge=1, le=240)


class AttemptStart(In):
    employee_id: uuid.UUID | None = None


class AnswerInput(In):
    choice: list[int] | None = Field(default=None, max_length=20)
    okng: Literal["OK", "NG"] | None = None
    text: str | None = Field(default=None, max_length=4000)
    client_seq: int = Field(ge=0, le=2_147_483_647)
    client_time: datetime | None = None


class AttemptSubmitInput(In):
    reason: Literal["user", "time_up"] | None = None


class MarksInput(In):
    marks: float | None = Field(ge=0, le=10_000)


class SessionContext(Out):
    kind: Literal["batch", "assessment_run"]
    batch_id: uuid.UUID | None = None
    run_id: uuid.UUID | None = None
    test_key: str | None = None
    test_index: int | None = None
    phase: Literal["pre", "test", "retest"]


class PaperRef(Out):
    paper_id: uuid.UUID
    version: int


class ExamSession(Out):
    id: uuid.UUID
    plant_id: uuid.UUID
    context: SessionContext
    share_mode: ShareMode
    status: Literal["open", "closed"]
    limit_min: int | None = None
    opened_at: datetime
    closed_at: datetime | None = None
    # null for trainings judged without a paper (typed marks, no evaluation); nullable in the spec (W2-8).
    paper: PaperRef | None = None
    join_url: str | None = None
    server_time: datetime
    # Issue 42: when the evaluator pressed Start test, the 4-digit code, and who the trainees wait for.
    started_at: datetime | None = None
    code: str | None = None
    evaluator_name: str | None = None


class JoinCode(Out):
    join_url: str | None = None
    qr_token: str
    expires_at: datetime


class AttemptQuestion(Out):
    question_key: str
    type: str
    text: str
    options: list[str] = Field(default_factory=list)
    marks: float | None = None
    subtopic: str | None = None
    image_url: str | None = None
    audio_url: str | None = None
    option_images: list[str | None] = Field(default_factory=list)
    option_audio: list[str | None] = Field(default_factory=list)


class AttemptAnswer(Out):
    question_key: str
    choice: list[int] = Field(default_factory=list)
    okng: Literal["OK", "NG"] | None = None
    text: str | None = None
    client_seq: int = 0
    marks: float | None = None
    override: bool = False


class Attempt(Out):
    id: uuid.UUID
    plant_id: uuid.UUID
    session_id: uuid.UUID
    employee_id: uuid.UUID
    status: Literal["answering", "submitted"]
    started_at: datetime
    deadline_at: datetime | None = None
    submitted_at: datetime | None = None
    submit_reason: Literal["user", "time_up", "session_closed"] | None = None
    server_time: datetime
    remaining_seconds: int | None = None
    questions: list[AttemptQuestion]
    answers: list[AttemptAnswer]


class AttemptSummary(Out):
    id: uuid.UUID
    employee_id: uuid.UUID
    status: Literal["answering", "submitted"]
    started_at: datetime | None = None
    deadline_at: datetime | None = None
    submitted_at: datetime | None = None
    answered: int = 0
    total: int = 0


class SavedAnswer(Out):
    question_key: str
    client_seq: int
    saved_at: datetime
    server_time: datetime
    deadline_at: datetime | None = None
    remaining_seconds: int | None = None
    applied: bool


class AttemptReceipt(Out):
    attempt_id: uuid.UUID
    status: Literal["submitted"]
    submitted_at: datetime
    submit_reason: Literal["user", "time_up", "session_closed"] | None = None
    answered: int = 0
    total: int = 0
    session_closed: bool = False  # issue 42: this submit was the last one, so the test closed by itself


class Group(Out):
    name: str
    pct: float
    ok: bool


class AttemptResult(Out):
    attempt_id: uuid.UUID
    pct: float | None = None
    passed: bool | None = Field(default=None, serialization_alias="pass", validation_alias="pass")
    pending_marks: int
    subs: dict[str, float] = Field(default_factory=dict)
    groups: list[Group] = Field(default_factory=list)
    sub_fails: list[str] = Field(default_factory=list)
    marks_got: float | None = None
    marks_total: float | None = None


class SignInCodesRequest(In):
    employee_ids: list[uuid.UUID] | None = Field(default=None, max_length=500)


class SignInCode(Out):
    employee_id: uuid.UUID
    emp_no: str
    name: str
    code: str
    expires_at: datetime


class SignInCodes(Out):
    data: list[SignInCode]
    server_time: datetime


# ---------------------------------------------------------------- issue 42: check-in, roll call, start
class CheckInInput(In):
    """Trainee phone: `code` (or `session_id`). The evaluator's desktop: `session_id` and `emp_no`."""

    code: str | None = Field(default=None, max_length=8)
    session_id: uuid.UUID | None = None
    emp_no: str | None = Field(default=None, max_length=16)


class CheckIn(Out):
    session_id: uuid.UUID
    employee_id: uuid.UUID
    emp_no: str
    name: str
    title: str
    evaluator_name: str | None = None
    joined_at: datetime | None = None
    present: bool = False
    state: Literal["waiting", "ready", "answering", "submitted", "closed"]
    attempt_id: uuid.UUID | None = None
    limit_min: int | None = None
    share_mode: ShareMode
    server_time: datetime


class RosterCounts(Out):
    members: int = 0
    joined: int = 0
    present: int = 0
    answering: int = 0
    submitted: int = 0


class RosterRow(Out):
    employee_id: uuid.UUID
    emp_no: str
    name: str
    state: Literal["not_joined", "waiting", "present", "answering", "submitted"]
    joined_at: datetime | None = None
    present: bool = False
    attempt_id: uuid.UUID | None = None
    answered: int = 0
    total: int = 0
    started_at: datetime | None = None
    deadline_at: datetime | None = None
    submitted_at: datetime | None = None


class Roster(Out):
    session: ExamSession
    counts: RosterCounts
    rows: list[RosterRow]


class AttendanceInput(In):
    present: list[uuid.UUID] = Field(default_factory=list, max_length=500)
