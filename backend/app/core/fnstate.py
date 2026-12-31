"""The role-switch decision for the current request, set by app.modules.org.gate.

None: the route is not a switch function (the old role checks apply).
(key, True): a role the caller holds has the function on, so the old role-code checks are skipped.
(key, False): no role has it on.
"""

from __future__ import annotations

from contextvars import ContextVar

FN_STATE: ContextVar[tuple[str, bool] | None] = ContextVar("fn_state", default=None)


def granted() -> bool:
    st = FN_STATE.get()
    return st is not None and st[1]


def denied() -> bool:
    st = FN_STATE.get()
    return st is not None and not st[1]


# True when a role of the caller (made on the admin Roles screen) may see answer keys: Papers or Evaluator on.
SEES_KEY: ContextVar[bool] = ContextVar("sees_key", default=False)
