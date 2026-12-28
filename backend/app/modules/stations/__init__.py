"""Stations module (W2-2): seats, skills, allocation, auto allocate, gaps, OJT placements, imports.

Hooks for other modules (no import needed from them into this package):
- approvals (W2-3): `service.APPROVAL_HANDLERS["level" | "area"]["on_approved" | "on_sent_back" | "on_withdrawn"]`
  with (session, plant_id, kind, [approval_part.payload, ...], actor_id).
- pathways (W2-3): `service.set_area_gate_resolver(fn)` so allocations pass the "Area / line allocation" gate.
- jobs: `service.JOBS["level-sync"](session, plant_id)`.
"""

from app.modules.stations.router import router

__all__ = ["router"]
