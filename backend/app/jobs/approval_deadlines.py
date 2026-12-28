"""Job approval-deadlines: steps past their time limit: auto-approve, escalate once or remind (approvals engine).

Run: python -m app.jobs.approval_deadlines [--plant CODE]   (Helm CronJob, suggested schedule: every 15 min).
Also POST /plants/{plant_id}/jobs/approval-deadlines/runs. See app/jobs/_cli.py for exit codes.
"""

import sys

from app.jobs._cli import main

if __name__ == "__main__":
    sys.exit(
        main(
            "approval-deadlines",
            "Approval steps past their time limit: auto-approve, escalate once or remind (approvals engine).",
        )
    )
