"""HTTP glue shared by the papers and assessments routers: the caller as an `Actor`, and service errors
turned into HTTPException (problem+json via the global handler)."""

from __future__ import annotations

import uuid
from collections.abc import Iterator
from contextlib import contextmanager

from fastapi import HTTPException

from app.auth.deps import CurrentUser, check_plant
from app.modules.papers.common import Actor, ServiceError


def actor_of(user: CurrentUser, plant_id: uuid.UUID) -> Actor:
    """Plant scope check, then the caller as the services see it."""
    check_plant(user, str(plant_id))
    try:
        user_id: uuid.UUID | None = uuid.UUID(user.user_id)
    except ValueError:
        user_id = None
    return Actor(
        plant_id=plant_id, user_id=user_id, roles=user.roles, key_by_switch=_key_by_switch(user.roles, plant_id)
    )


def _key_by_switch(codes: frozenset[str], plant_id: uuid.UUID) -> bool:
    """Roles have no fixed codes any more: the answer key is shown when the role switch gate let this call through
    (Papers or Evaluator functions on), or to central."""
    from app.core import fnstate

    return "central" in codes or fnstate.granted() or fnstate.SEES_KEY.get()


@contextmanager
def service_errors() -> Iterator[None]:
    try:
        yield
    except ServiceError as exc:
        raise HTTPException(exc.status, detail={"code": exc.code, "detail": exc.detail or None}) from exc
