"""Pydantic v2 shapes of the Batches tag (docs/api/openapi.yaml components.schemas)."""

from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

ShareMode = Literal["devices", "desk", "paper", "screen"]
BatchStatus = Literal["planned", "pre_test_open", "training", "test_open", "scoring", "approval", "done", "cancelled"]
RoleCode = str


class In(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Out(BaseModel):
    model_config = ConfigDict(extra="ignore")


# ---------------------------------------------------------------- inputs
class BatchTestIn(In):
    test_key: str = Field(min_length=1, max_length=64)
    name: str = Field(min_length=1, max_length=200)
    topics: list[str] = Field(default_factory=list, max_length=200)
    day: int = Field(ge=1)


Plan = dict[str, list[int]]


class BatchCreate(In):
    shop_id: uuid.UUID
    training_id: uuid.UUID
    name: str | None = Field(default=None, max_length=200)
    kind: Literal["new", "refresher"]
    category_ids: list[uuid.UUID] = Field(default_factory=list)
    employee_ids: list[uuid.UUID] = Field(min_length=1, max_length=500)
    start_on: date
    shift: str = Field(max_length=20)
    venue: str = Field(max_length=200)
    evaluator_id: uuid.UUID | None = None
    days: int | None = Field(default=None, ge=1, le=365)
    plan: Plan | None = None
    offsets: list[int] | None = None
    tests: list[BatchTestIn] | None = None
    final_by: Literal["average", "final"] | None = None
    focus: list[str] | None = None
    retest_scope: Literal["failed", "all"] | None = None
    retrain_round: int | None = Field(default=None, ge=1)
    retest_only: dict[uuid.UUID, list[str]] | None = None
    no_teaching: bool | None = None


class BatchPatch(In):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    start_on: date | None = None
    shift: str | None = Field(default=None, max_length=20)
    venue: str | None = Field(default=None, max_length=200)
    evaluator_id: uuid.UUID | None = None


class MembersInput(In):
    employee_ids: list[uuid.UUID] = Field(min_length=1, max_length=500)


class BatchMemberPatch(In):
    station_code: str | None = Field(default=None, max_length=32)
    check_note: str | None = Field(default=None, max_length=2000)


class AbsenteeMoveInput(In):
    start_on: date


class BatchPlanInput(In):
    days: int = Field(ge=1, le=365)
    plan: Plan
    offsets: list[int] | None = None


class BatchTestsInput(In):
    tests: list[BatchTestIn] = Field(min_length=1, max_length=50)
    final_by: Literal["average", "final"]


class DeliveredTopicsInput(In):
    topics: list[str] = Field(max_length=200)


class StatusChangeInput(In):
    status: Literal["training", "test_open", "scoring"]
    note: str | None = Field(default=None, max_length=500)


class ManualScoreInput(In):
    phase: Literal["pre", "test"]
    pct: float | None = Field(ge=-1, le=100)

    @field_validator("pct")
    @classmethod
    def _absent_or_pct(cls, v: float | None) -> float | None:
        if v is not None and -1 < v < 0:
            raise ValueError("-1 = absent, else 0..100")
        return v


class SubtopicScoreInput(In):
    pct: float = Field(ge=0, le=100)


class CheckInput(In):
    phase: Literal["pre", "test"]
    value: Literal["OK", "NG"]


class RetestInput(In):
    employee_ids: list[uuid.UUID] = Field(min_length=1, max_length=500)


class ApproveInput(In):
    note: str | None = Field(default=None, max_length=2000)


class CancelInput(In):
    reason: str = Field(min_length=1, max_length=500)


class NoteInput(In):
    note: str = Field(min_length=1, max_length=2000)


class DecisionInput(In):
    choice: str = Field(min_length=1, max_length=200)


class RetrainBatchInput(In):
    shop_id: uuid.UUID
    training_id: uuid.UUID
    employee_ids: list[uuid.UUID] = Field(min_length=1, max_length=500)
    start_on: date


# ---------------------------------------------------------------- outputs
class BatchTestOut(Out):
    test_key: str
    name: str
    topics: list[str]
    day: int


class Decision(Out):
    choice: str
    role_code: RoleCode | None = None
    by: str | None = None
    at: datetime | None = None


TestState = Literal[
    "not_joined", "waiting", "present", "answering", "submitted", "scored", "to_mark", "not_submitted", "absent"
]


class AutoScore(Out):
    pct: float
    passed: bool | None = Field(default=None, serialization_alias="pass", validation_alias="pass")
    pending: int = 0
    subs: dict[str, float] = Field(default_factory=dict)
    marks_got: float | None = None
    marks_total: float | None = None


class BatchMember(Out):
    employee_id: uuid.UUID
    station_code: str | None = None
    check_note: str | None = None
    manual_pct: float | None = None
    manual_pre_pct: float | None = None
    manual_subs: dict[str, float] = Field(default_factory=dict)
    checks: dict[str, Literal["OK", "NG"]] = Field(default_factory=dict)
    pre_checks: dict[str, Literal["OK", "NG"]] = Field(default_factory=dict)
    retest_only: list[str] = Field(default_factory=list)
    decision: Decision | None = None
    edited: bool = False
    attempt_id: uuid.UUID | None = None
    attempt_status: Literal["answering", "submitted"] | None = None
    # Issue 42/38: roll call of the shown test (None = no roll call), the status chain, the server's score.
    present: bool | None = None
    test_state: TestState | None = None
    auto_score: AutoScore | None = None


class TakenScore(Out):
    employee_id: uuid.UUID
    pct: float
    subs: dict[str, float] = Field(default_factory=dict)
    absent: bool = False
    edited: bool = False


class TakenTest(Out):
    test_key: str
    name: str
    topics: list[str]
    at: datetime
    share_mode: ShareMode | None = None
    limit_min: int | None = None
    present_ids: list[uuid.UUID] | None = None  # the evaluator's roll call (None: no roll call)
    scores: list[TakenScore]


class ResultApprovalStep(Out):
    seq: int
    role_code: RoleCode
    status: Literal["waiting", "pending", "approved"]
    by_id: uuid.UUID | None = None
    for_ids: list[str] = Field(default_factory=list)
    at: datetime | None = None
    note: str | None = None
    need: int | None = None
    signed: list[str] = Field(default_factory=list)
    with_roles: list[RoleCode] = Field(default_factory=list)
    signed_roles: list[RoleCode] = Field(default_factory=list)
    due: dict[str, Any] | None = None
    due_at: datetime | None = None
    late: bool = False


class Hold(Out):
    request_id: uuid.UUID | None = None
    status: Literal["pending", "returned"]
    note: str | None = None


class PinnedPaper(Out):
    paper_id: uuid.UUID
    version: int
    version_id: uuid.UUID | None = None  # the pinned paper_version row (W2-8)


class Moved(Out):
    employee_ids: list[uuid.UUID]
    to_batch_id: uuid.UUID
    at: datetime | None = None


class HistoryItem(Out):
    at: datetime | None = None
    by: str
    what: str


class Batch(Out):
    id: uuid.UUID
    plant_id: uuid.UUID
    shop_id: uuid.UUID
    training_id: uuid.UUID
    name: str
    kind: Literal["new", "refresher"]
    category_ids: list[uuid.UUID] = Field(default_factory=list)
    members: list[BatchMember]
    start_on: date
    days: int
    offsets: list[int] | None = None
    plan: dict[str, list[int]] = Field(default_factory=dict)
    shift: str
    venue: str
    evaluator_id: uuid.UUID | None = None
    status: BatchStatus
    delivered_topics: list[str] = Field(default_factory=list)
    share_mode: ShareMode | None = None
    open_session_id: uuid.UUID | None = None
    tests: list[BatchTestOut] = Field(default_factory=list)
    taken: list[TakenTest] = Field(default_factory=list)
    final_by: Literal["average", "final"]
    focus: list[str] = Field(default_factory=list)
    retest_scope: Literal["failed", "all"] | None = None
    retrain_round: int | None = None
    hold: Hold | None = None
    approvals: list[ResultApprovalStep] = Field(default_factory=list)
    second_test: bool = False
    paper: PinnedPaper | None = None
    from_batch_id: uuid.UUID | None = None
    moved: list[Moved] = Field(default_factory=list)
    history: list[HistoryItem] = Field(default_factory=list)
    created_at: datetime | None = None
    updated_at: datetime | None = None
    created_by: uuid.UUID | None = None


class ChangeResult(Out):
    status: Literal["done", "pending"]
    approval_request_id: uuid.UUID | None = None
    resource_id: uuid.UUID | None = None


class ImportRowError(Out):
    row: int
    field: str | None = None
    message: str


class ScoreImportResult(Out):
    phase: Literal["pre", "test"]
    rows: int
    applied: int
    errors: list[ImportRowError]
    batch: Batch


class RetrainInfo(Out):
    round: int
    focus: list[str] = Field(default_factory=list)


class Result(Out):
    id: uuid.UUID
    plant_id: uuid.UUID
    employee_id: uuid.UUID
    shop_id: uuid.UUID
    training_id: uuid.UUID
    batch_id: uuid.UUID | None = None
    run_id: uuid.UUID | None = None
    date: date
    kind: Literal["new", "refresher"]
    pct: float
    passed: bool = Field(serialization_alias="pass", validation_alias="pass")
    pre_pct: float | None = None
    subs: dict[str, float] = Field(default_factory=dict)
    attempts: int
    reward_ids: list[uuid.UUID] = Field(default_factory=list)
    decision: str | None = None
    retrain: RetrainInfo | None = None


class RetrainDue(Out):
    training_id: uuid.UUID
    employee_id: uuid.UUID
    focus: list[str]
    retest: list[str]
    round: int
    last: bool
    decide_role_code: RoleCode | None = None
    date: date


class RefresherDue(Out):
    group_key: str
    training_id: uuid.UUID
    from_batch_id: uuid.UUID | None = None
    name: str
    due_on: date
    employee_ids: list[uuid.UUID]
    start_on: date
    refresher_id: uuid.UUID | None = None
    ready: bool


class NotEligible(Out):
    employee_id: uuid.UUID
    reason: str


class WaitingList(Out):
    training_id: uuid.UUID
    employee_ids: list[uuid.UUID]
    not_eligible: list[NotEligible] = Field(default_factory=list)


StandingState = Literal[
    "passed",
    "failed",
    "in_batch",
    "pending",
    "refresher_due",
    "skipped",
    "done_elsewhere",
    "at_station",
    "in_series",
    "de_skilled",
    "retrain",
]


class TrainingStanding(Out):
    training_id: uuid.UUID
    state: StandingState
    last_result_id: uuid.UUID | None = None
    due_on: date | None = None
    reason: str | None = None


class Standing(Out):
    employee_id: uuid.UUID
    trainings: list[TrainingStanding]
    rewards_held: list[uuid.UUID] = Field(default_factory=list)
