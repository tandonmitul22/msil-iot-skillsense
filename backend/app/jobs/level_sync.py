"""Job level-sync: Station levels from finished batches and passed results (stations level sync).

Run: python -m app.jobs.level_sync [--plant CODE]   (Helm CronJob, suggested schedule: after batch results (hourly)).
Also POST /plants/{plant_id}/jobs/level-sync/runs. See app/jobs/_cli.py for exit codes.
"""

import sys

from app.jobs._cli import main

if __name__ == "__main__":
    sys.exit(main("level-sync", "Station levels from finished batches and passed results (stations level sync)."))
