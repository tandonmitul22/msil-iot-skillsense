"""Job batch-deadlines (result deadlines): late batch result steps are approved as System, passed on or reminded.

Run: python -m app.jobs.result_deadlines [--plant CODE]   (Helm CronJob, suggested schedule: every 15 min).
Also POST /plants/{plant_id}/jobs/batch-deadlines/runs. See app/jobs/_cli.py for exit codes.
"""

import sys

from app.jobs._cli import main

if __name__ == "__main__":
    sys.exit(
        main(
            "batch-deadlines",
            "Batch result steps past their time limit: approve as System, pass on, or remind once.",
            module="result_deadlines",
        )
    )
