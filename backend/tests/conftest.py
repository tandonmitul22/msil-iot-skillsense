"""Root test set-up: the cross-module wiring is registered as in the running app (app.modules.wiring)."""

import app.modules.wiring  # noqa: F401 - registers approval handlers, ports and jobs
