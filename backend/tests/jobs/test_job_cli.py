"""W2-8: the scheduled jobs run as `python -m app.jobs.<name>` (Kubernetes CronJobs) through the job registry."""

from __future__ import annotations

import importlib
import uuid
from collections.abc import Iterator
from typing import Any

import pytest
import sqlalchemy as sa
from sqlalchemy.orm import Session

from app.jobs import _cli, exam_sweep
from tests import pg

CLI_JOBS = {
    "approval_deadlines": "approval-deadlines",
    "result_deadlines": "batch-deadlines",
    "refresher_run": "refresher-run",
    "level_sync": "level-sync",
}


@pytest.fixture(scope="module")
def jobs_engine(tmp_path_factory: pytest.TempPathFactory) -> Iterator[sa.Engine]:
    """Its own database: the CLI commits, so it must not share rows with the rolled-back tests."""
    eng = pg.database("jobs", tmp_path_factory)
    with eng.begin() as c:
        c.execute(
            sa.text("INSERT INTO plant (id, code, name, location) VALUES (:i, 'JB', 'Jobs plant', 'X')"),
            {"i": uuid.uuid4()},
        )
    yield eng


@pytest.mark.parametrize("module", sorted(CLI_JOBS))
def test_every_job_module_has_a_cli(module: str) -> None:
    mod = importlib.import_module(f"app.jobs.{module}")
    assert "python -m app.jobs." + module in (mod.__doc__ or "")
    with pytest.raises(SystemExit) as done:
        _cli.main(CLI_JOBS[module], "x", ["--help"])
    assert done.value.code == 0


@pytest.mark.parametrize("job", sorted(CLI_JOBS.values()))
def test_cli_records_a_job_run_per_plant(job: str, jobs_engine: sa.Engine, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(_cli, "get_engine", lambda: jobs_engine)
    assert _cli.main(job, "x", ["--plant", "JB"]) == 0
    assert _cli.main(job, "x", ["--plant", "NOPE"]) == 2
    with jobs_engine.connect() as c:
        status = c.execute(
            sa.text("SELECT status FROM job_run WHERE job_name = :j ORDER BY created_at DESC LIMIT 1"), {"j": job}
        ).scalar()
    assert status == "done"


def test_exam_sweep_sweeps_every_n_seconds_for_a_minute(monkeypatch: pytest.MonkeyPatch) -> None:
    now = [0.0]
    calls: list[float] = []

    class FakeSession:
        def __enter__(self) -> FakeSession:
            return self

        def __exit__(self, *_: Any) -> None:
            return None

        def commit(self) -> None:
            return None

    def fake_sweep(session: Session) -> int:
        calls.append(now[0])
        return 1

    def sleep(s: float) -> None:
        now[0] += s

    monkeypatch.setattr(exam_sweep, "sweep_deadlines", fake_sweep)
    sweeps, n = exam_sweep.sweep_for(FakeSession, 15, 50, clock=lambda: now[0], sleep=sleep)  # type: ignore[arg-type]
    assert (sweeps, n, calls) == (4, 4, [0.0, 15.0, 30.0, 45.0])
    calls.clear()
    assert exam_sweep.sweep_for(FakeSession, 15, 0, clock=lambda: now[0], sleep=sleep)[0] == 1  # type: ignore[arg-type]


def test_exam_sweep_cli_runs_on_a_database(jobs_engine: sa.Engine, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(exam_sweep, "get_engine", lambda: jobs_engine)
    assert exam_sweep.main(["--for", "0"]) == 0
    with pytest.raises(SystemExit):
        exam_sweep.main(["--every", "0"])
