"""Shared command line for the scheduled jobs (Kubernetes CronJobs run `python -m app.jobs.<name>`).

Each run goes through the job registry (app.modules.org.jobs.run_job), so it records a job_run row per plant,
refuses to start while the same job runs (409), and rolls back a failed runner. Exit code: 0 all plants done,
1 a plant failed, 2 no plant matched.
"""

from __future__ import annotations

import argparse
import logging
from collections.abc import Sequence

from sqlalchemy import select
from sqlalchemy.orm import sessionmaker

import app.modules.wiring  # noqa: F401 - registers the cross-module jobs and handlers
from app.core.config import get_settings
from app.core.db import get_engine
from app.core.errors import ProblemError
from app.modules.org.jobs import run_job
from app.modules.org.models import Plant


def main(job_name: str, description: str, argv: Sequence[str] | None = None, *, module: str | None = None) -> int:
    """module: the CLI module name when it differs from the job name (result_deadlines runs batch-deadlines)."""
    module = module or job_name.replace("-", "_")
    logging.basicConfig(level=get_settings().log_level, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    log = logging.getLogger(f"app.jobs.{module}")
    parser = argparse.ArgumentParser(prog=f"python -m app.jobs.{module}", description=description)
    parser.add_argument("--plant", help="plant code (default: every plant)")
    args = parser.parse_args(argv)
    factory = sessionmaker(bind=get_engine(), expire_on_commit=False)
    failed = 0
    with factory() as session:
        stmt = select(Plant).order_by(Plant.code)
        if args.plant:
            stmt = stmt.where(Plant.code == args.plant)
        plants = list(session.scalars(stmt))
        if not plants:
            log.error("no plant found")
            return 2
        for plant in plants:
            try:
                run = run_job(session, job_name, plant.id)
                session.commit()
            except ProblemError as exc:
                session.rollback()
                log.error("%s plant=%s: %s", job_name, plant.code, exc.detail)
                failed += 1
                continue
            log.info("%s plant=%s status=%s %s", job_name, plant.code, run.status, run.summary)
            failed += run.status != "done"
    return 1 if failed else 0
