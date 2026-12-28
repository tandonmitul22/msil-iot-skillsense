"""Approvals: one queue for every change, part handlers, submission previews (W2-3).

Other modules create requests with `service.submit(...)` and register a `service.Handler` per kind.
"""

from app.modules.approvals.router import router

__all__ = ["router"]
