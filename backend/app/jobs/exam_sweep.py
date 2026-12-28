"""Exam deadline sweeper: submits attempts past deadline_at + 30 s with submit_reason time_up (exam-flow.md).

Run: python -m app.jobs.exam_sweep [--every 15] [--for 50]
A Kubernetes CronJob cannot run more often than once a minute, so one run sweeps every `--every` seconds for
`--for` seconds (default: 4 sweeps in 50 s) and exits; schedule it every minute with concurrencyPolicy Forbid.
`--for 0` sweeps once. Assessment run attempts it submits are scored into their run (exam.service).
Not a job_run job: it is plant-wide and runs every few seconds, so it only logs what it did.
Exit code: 0 done, 1 a sweep failed.
"""

from __future__ import annotations

import argparse
import logging
import sys
import time
from collections.abc import Callable, Sequence

from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session, sessionmaker

import app.modules.wiring  # noqa: F401 - the exam engine scores assessment attempts through its ports
from app.core.config import get_settings
from app.core.db import get_engine
from app.modules.exam.service import sweep_deadlines

log = logging.getLogger("app.jobs.exam_sweep")


def sweep_for(
    factory: Callable[[], Session],
    every_s: float,
    for_s: float,
    *,
    clock: Callable[[], float] = time.monotonic,
    sleep: Callable[[float], None] = time.sleep,
) -> tuple[int, int]:
    """Sweep now and then every `every_s` seconds until `for_s` has passed. Returns (sweeps, attempts submitted)."""
    end = clock() + max(0.0, for_s)
    sweeps = submitted = 0
    while True:
        with factory() as session:
            n = sweep_deadlines(session)
            session.commit()
        sweeps += 1
        submitted += n
        if n:
            log.info("exam sweep: %s attempts submitted (time up)", n)
        if clock() + every_s > end:
            return sweeps, submitted
        sleep(every_s)


def main(argv: Sequence[str] | None = None) -> int:
    logging.basicConfig(level=get_settings().log_level, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    parser = argparse.ArgumentParser(prog="python -m app.jobs.exam_sweep", description=__doc__.splitlines()[0])
    parser.add_argument("--every", type=float, default=15.0, help="seconds between sweeps (default 15)")
    parser.add_argument("--for", dest="for_s", type=float, default=50.0, help="seconds to keep sweeping (default 50)")
    args = parser.parse_args(argv)
    if args.every <= 0:
        parser.error("--every must be more than 0")
    factory = sessionmaker(bind=get_engine(), expire_on_commit=False)
    try:
        sweeps, submitted = sweep_for(factory, args.every, args.for_s)
    except SQLAlchemyError:
        log.exception("exam sweep failed")
        return 1
    log.info("exam sweep: %s sweeps, %s attempts submitted", sweeps, submitted)
    return 0


if __name__ == "__main__":
    sys.exit(main())
