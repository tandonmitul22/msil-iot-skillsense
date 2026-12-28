"""Job refresher-run: Refresher workflow: notices, checks and automatic refresher batches (Workflows > Refreshers).

Run: python -m app.jobs.refresher_run [--plant CODE]   (Helm CronJob, suggested schedule: daily).
Also POST /plants/{plant_id}/jobs/refresher-run/runs. See app/jobs/_cli.py for exit codes.
"""

import sys

from app.jobs._cli import main

if __name__ == "__main__":
    sys.exit(
        main(
            "refresher-run",
            "Refresher workflow: notices, checks and automatic refresher batches (Workflows > Refreshers).",
        )
    )
