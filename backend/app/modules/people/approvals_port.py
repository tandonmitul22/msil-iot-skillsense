"""Adding an employee needs approval (Workflows > Adding an employee, WF-17) through the approvals engine (W2-3).

`engine_submit` is the default `EmployeeSubmitter` of people.service: it asks the shop's `employee` workflow for
its steps, and with steps it opens one `employee` request with a part per new person. No workflow (or nobody
left to sign) = the people are in at once (None). Decisions come back through the `employee` handler
(app.modules.wiring), which calls `employee_request_approved` or `employee_request_dropped`.
"""

from __future__ import annotations

import uuid

from sqlalchemy.orm import Session

from app.modules.approvals import service as approvals
from app.modules.people.service import EmployeeSubmission
from app.modules.workflows import service as workflows


def engine_submit(session: Session, sub: EmployeeSubmission) -> uuid.UUID | None:
    steps = workflows.flow_steps(session, sub.plant_id, "employee", sub.shop_id)
    if not steps or not sub.employees:
        return None
    actor = approvals.actor_for(session, str(sub.submitted_by), ())
    parts = [approvals.PartIn("employee", e.id, f"{e.name} ({e.emp_no})", "new", "Add") for e in sub.employees]
    n = len(sub.employees)
    title = f"Add {sub.employees[0].name}" if n == 1 else f"Add {n} people"
    diff = [{"field": "employee", "after": f"{e.emp_no} {e.name}"} for e in sub.employees]
    req = approvals.submit(
        session, sub.plant_id, actor, sub.shop_id, "employee", parts, title, "new", "/people", diff, "", steps
    )
    return req.id if req.status == "pending" else None
