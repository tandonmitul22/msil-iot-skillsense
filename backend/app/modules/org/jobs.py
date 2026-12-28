"""Background job registry behind POST/GET /plants/{plant_id}/jobs/{job_name} (W2-1 owns job_run).

Other modules add their job once, at import time of their package:

    from app.modules.org.jobs import JobOutcome, register_job

    def run_batch_deadlines(session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID | None) -> JobOutcome:
        ...
        return JobOutcome(summary="3 reminders sent")

    register_job("batch-deadlines", run_batch_deadlines, schedule="every 15 min")

A runner works inside the caller's transaction (in a savepoint) and must not commit. Failures are recorded on the
job_run row (status failed) and the runner's writes are rolled back.
"""

from __future__ import annotations

import logging
import uuid
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.errors import ProblemError
from app.modules.org.models import JobRun

log = logging.getLogger(__name__)

JOB_NAMES = ("hr-sync", "approval-deadlines", "batch-deadlines", "refresher-run", "level-sync")
DEFAULT_ROLES = frozenset({"central", "pctl"})


@dataclass(frozen=True)
class JobOutcome:
    summary: str
    pending: int | None = None
    mode: str | None = None  # HR sync: full | delta
    watermark: datetime | None = None  # HR sync: max updated_at seen; the next delta starts here (minus overlap)


JobRunner = Callable[[Session, uuid.UUID, uuid.UUID | None], JobOutcome]


@dataclass(frozen=True)
class JobSpec:
    name: str
    runner: JobRunner
    roles: frozenset[str]
    schedule: str


_REGISTRY: dict[str, JobSpec] = {}


def register_job(
    name: str, runner: JobRunner, *, roles: Iterable[str] = DEFAULT_ROLES, schedule: str = "manual"
) -> None:
    """Make `name` runnable from the API and the CLI. `roles` may trigger it (x-roles of runJob)."""
    if name not in JOB_NAMES:
        raise ValueError(f"unknown job name {name!r}; add it to the JobName enum and job_run CHECK first")
    _REGISTRY[name] = JobSpec(name, runner, frozenset(roles), schedule)


def job_spec(name: str) -> JobSpec:
    spec = _REGISTRY.get(name)
    if spec is None:
        raise ProblemError(404, "not-found", f"job {name} is not set up yet")
    return spec


def run_job(
    session: Session,
    name: str,
    plant_id: uuid.UUID,
    *,
    shop_id: uuid.UUID | None = None,
    started_by: uuid.UUID | None = None,
    runner: JobRunner | None = None,
) -> JobRun:
    """Record a job_run and run the job now, in this transaction. 409 when the job is already running.

    shortcut: runs inline in the request (a few seconds for HR sync). Move to a worker queue if a job gets slow.
    """
    spec = job_spec(name)
    now = datetime.now(UTC)
    run = JobRun(
        id=uuid.uuid4(),
        plant_id=plant_id,
        job_name=name,
        shop_id=shop_id,
        status="running",
        started_at=now,
        created_by=started_by,
    )
    try:
        with session.begin_nested():
            session.add(run)
    except IntegrityError as exc:
        raise ProblemError(409, "conflict", f"{name} is already running") from exc
    try:
        with session.begin_nested():
            outcome = (runner or spec.runner)(session, plant_id, shop_id)
        run.status, run.summary, run.pending = "done", outcome.summary, outcome.pending
        run.mode, run.watermark = outcome.mode, outcome.watermark
    except ProblemError:
        raise
    except Exception as exc:  # any runner error is recorded on the run, not raised to the caller
        log.exception("job %s failed plant=%s", name, plant_id)
        run.status, run.summary, run.error = "failed", "failed, see server log", type(exc).__name__
    run.finished_at = datetime.now(UTC)
    session.flush()
    return run


def last_run(session: Session, name: str, plant_id: uuid.UUID) -> JobRun | None:
    return session.scalars(
        select(JobRun)
        .where(JobRun.plant_id == plant_id, JobRun.job_name == name)
        .order_by(JobRun.started_at.desc().nulls_last(), JobRun.created_at.desc())
        .limit(1)
    ).first()


def _hr_sync(session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID | None) -> JobOutcome:
    from app.jobs.hr_sync import sync_plant  # late import: hr_sync imports this module

    return sync_plant(session, plant_id)


register_job("hr-sync", _hr_sync, roles={"central", "pctl", "sadmin", "hr"}, schedule="nightly (helm hrSync.schedule)")
