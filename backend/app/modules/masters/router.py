"""Masters endpoints (W2-2): categories, outcomes, trigger events, stations, WIS steps, catalogue."""

from __future__ import annotations

import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.orm import Session

from app.auth.deps import CurrentUser, check_plant, require_roles
from app.core.db import get_session
from app.modules.masters import schemas as s
from app.modules.masters import service as svc
from app.modules.masters.common import DEFAULT_LIMIT, MAX_LIMIT, actor_id, as_uuid, page_query, require_caps
from app.modules.masters.models import Station

router = APIRouter(tags=["Masters"])

DB = Annotated[Session, Depends(get_session)]
AnyUser = Annotated[CurrentUser, Depends(require_roles())]
CategoryEditor = Annotated[CurrentUser, Depends(require_roles("central", "pctl", "sadmin", "vic"))]
MasterEditor = Annotated[CurrentUser, Depends(require_roles("central", "pctl"))]
Cursor = Annotated[str | None, Query()]
Limit = Annotated[int, Query(ge=1, le=MAX_LIMIT)]


def _plant(user: CurrentUser, plant_id: str) -> uuid.UUID:
    check_plant(user, plant_id)
    return as_uuid(plant_id, "plant")


# ---------------------------------------------------------------- categories
@router.get("/plants/{plant_id}/categories", response_model=s.CategoryPage, operation_id="listCategories")
def list_categories(plant_id: str, user: AnyUser, db: DB, cursor: Cursor = None, limit: Limit = DEFAULT_LIMIT) -> Any:
    rows, page = page_query(db, svc.list_categories(_plant(user, plant_id)), cursor, limit)
    return {"data": rows, "page": page}


@router.post(
    "/plants/{plant_id}/categories",
    response_model=s.Category,
    status_code=status.HTTP_201_CREATED,
    operation_id="createCategory",
)
def create_category(plant_id: str, body: s.CategoryInput, user: CategoryEditor, db: DB) -> Any:
    pid = _plant(user, plant_id)
    require_caps(db, user, pid, "masters", "pathway")
    return svc.create_category(db, pid, actor_id(user), body.name, body.note, body.code)


@router.patch("/plants/{plant_id}/categories/{category_id}", response_model=s.Category, operation_id="updateCategory")
def update_category(plant_id: str, category_id: str, body: s.CategoryPatch, user: CategoryEditor, db: DB) -> Any:
    pid = _plant(user, plant_id)
    require_caps(db, user, pid, "masters", "pathway")
    return svc.update_category(db, pid, as_uuid(category_id, "category"), body.model_dump(exclude_unset=True))


@router.delete(
    "/plants/{plant_id}/categories/{category_id}", status_code=status.HTTP_204_NO_CONTENT, operation_id="deleteCategory"
)
def delete_category(plant_id: str, category_id: str, user: CategoryEditor, db: DB) -> Response:
    pid = _plant(user, plant_id)
    require_caps(db, user, pid, "masters", "pathway")
    svc.delete_category(db, pid, as_uuid(category_id, "category"), actor_id(user))
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ---------------------------------------------------------------- outcomes
def _outcome(row: Any) -> dict[str, Any]:
    out = s.Outcome.model_validate(row, from_attributes=True).model_dump()
    out["order"] = row.sort_order
    return out


@router.get("/plants/{plant_id}/outcomes", response_model=s.OutcomePage, operation_id="listOutcomes")
def list_outcomes(plant_id: str, user: AnyUser, db: DB, cursor: Cursor = None, limit: Limit = DEFAULT_LIMIT) -> Any:
    rows, page = page_query(db, svc.list_outcomes(_plant(user, plant_id)), cursor, limit)
    return {"data": [_outcome(r) for r in rows], "page": page}


@router.post(
    "/plants/{plant_id}/outcomes",
    response_model=s.Outcome,
    status_code=status.HTTP_201_CREATED,
    operation_id="createOutcome",
)
def create_outcome(plant_id: str, body: s.OutcomeInput, user: MasterEditor, db: DB) -> Any:
    pid = _plant(user, plant_id)
    require_caps(db, user, pid, "masters")
    row = svc.create_outcome(db, pid, actor_id(user), body.name, body.kind, body.order, body.validity_months, body.code)
    return _outcome(row)


@router.patch("/plants/{plant_id}/outcomes/{outcome_id}", response_model=s.Outcome, operation_id="updateOutcome")
def update_outcome(plant_id: str, outcome_id: str, body: s.OutcomePatch, user: MasterEditor, db: DB) -> Any:
    pid = _plant(user, plant_id)
    require_caps(db, user, pid, "masters")
    return _outcome(svc.update_outcome(db, pid, as_uuid(outcome_id, "outcome"), body.model_dump(exclude_unset=True)))


@router.delete(
    "/plants/{plant_id}/outcomes/{outcome_id}", status_code=status.HTTP_204_NO_CONTENT, operation_id="deleteOutcome"
)
def delete_outcome(plant_id: str, outcome_id: str, user: MasterEditor, db: DB) -> Response:
    pid = _plant(user, plant_id)
    require_caps(db, user, pid, "masters")
    svc.delete_outcome(db, pid, as_uuid(outcome_id, "outcome"), actor_id(user))
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ---------------------------------------------------------------- trigger events
@router.get("/plants/{plant_id}/trigger-events", response_model=s.TriggerEventPage, operation_id="listTriggerEvents")
def list_trigger_events(
    plant_id: str, user: AnyUser, db: DB, cursor: Cursor = None, limit: Limit = DEFAULT_LIMIT
) -> Any:
    rows, page = page_query(db, svc.list_trigger_events(_plant(user, plant_id)), cursor, limit)
    return {"data": rows, "page": page}


@router.post(
    "/plants/{plant_id}/trigger-events",
    response_model=s.TriggerEvent,
    status_code=status.HTTP_201_CREATED,
    operation_id="createTriggerEvent",
)
def create_trigger_event(plant_id: str, body: s.TriggerEventInput, user: MasterEditor, db: DB) -> Any:
    pid = _plant(user, plant_id)
    require_caps(db, user, pid, "masters")
    return svc.create_trigger_event(db, pid, actor_id(user), body.name, body.source, body.code)


@router.patch(
    "/plants/{plant_id}/trigger-events/{trigger_event_id}",
    response_model=s.TriggerEvent,
    operation_id="updateTriggerEvent",
)
def update_trigger_event(
    plant_id: str, trigger_event_id: str, body: s.TriggerEventPatch, user: MasterEditor, db: DB
) -> Any:
    pid = _plant(user, plant_id)
    require_caps(db, user, pid, "masters")
    changes = body.model_dump(exclude_unset=True)
    return svc.update_trigger_event(db, pid, as_uuid(trigger_event_id, "trigger event"), changes)


@router.delete(
    "/plants/{plant_id}/trigger-events/{trigger_event_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    operation_id="deleteTriggerEvent",
)
def delete_trigger_event(plant_id: str, trigger_event_id: str, user: MasterEditor, db: DB) -> Response:
    pid = _plant(user, plant_id)
    require_caps(db, user, pid, "masters")
    svc.delete_trigger_event(db, pid, as_uuid(trigger_event_id, "trigger event"), actor_id(user))
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ---------------------------------------------------------------- stations
def station_out(row: Station, steps: list[Any]) -> dict[str, Any]:
    return {
        "id": row.id,
        "plant_id": row.plant_id,
        "shop_id": row.shop_id,
        "code": row.code,
        "name": row.name,
        "group_name": row.group_name,
        "line": row.line,
        "area": row.area,
        "wis_rev": row.wis_rev,
        "maru": row.maru,
        "four_m": row.four_m,
        "wis_steps": [{"seq": w.seq, "text": w.step_text, "kind": w.kind} for w in steps],
        "changed_steps": list(row.changed_steps or []),
        "retired_at": row.deleted_at,
        "created_at": row.created_at,
        "updated_at": row.updated_at,
        "created_by": row.created_by,
    }


@router.get("/plants/{plant_id}/stations", response_model=s.StationPage, operation_id="listStations")
def list_stations(
    plant_id: str,
    user: AnyUser,
    db: DB,
    shop_id: Annotated[uuid.UUID | None, Query()] = None,
    group_name: Annotated[str | None, Query()] = None,
    code: Annotated[str | None, Query()] = None,
    include_retired: Annotated[bool, Query()] = False,
    cursor: Cursor = None,
    limit: Limit = DEFAULT_LIMIT,
) -> Any:
    stmt = svc.list_stations(_plant(user, plant_id), shop_id, group_name, code, include_retired)
    rows, page = page_query(db, stmt, cursor, limit)
    steps = svc.wis_steps_of(db, [r.id for r in rows])
    return {"data": [station_out(r, steps[r.id]) for r in rows], "page": page}


@router.get("/plants/{plant_id}/stations/{station_id}", response_model=s.Station, operation_id="getStation")
def get_station(plant_id: str, station_id: str, user: AnyUser, db: DB) -> Any:
    row = svc.get_station(db, _plant(user, plant_id), as_uuid(station_id, "station"))
    return station_out(row, svc.wis_steps_of(db, [row.id])[row.id])


@router.put("/plants/{plant_id}/stations/{station_id}/wis-steps", response_model=s.Station, operation_id="setWisSteps")
def set_wis_steps(plant_id: str, station_id: str, body: s.WisStepsInput, user: MasterEditor, db: DB) -> Any:
    pid = _plant(user, plant_id)
    require_caps(db, user, pid, "masters")
    steps = [(w.seq, w.text, w.kind) for w in body.steps]
    row = svc.set_wis_steps(db, pid, as_uuid(station_id, "station"), steps, body.changed_steps, actor_id(user))
    return station_out(row, svc.wis_steps_of(db, [row.id])[row.id])


@router.get(
    "/plants/{plant_id}/catalogue-trainings",
    response_model=s.CatalogueTrainingPage,
    operation_id="listCatalogueTrainings",
)
def list_catalogue(plant_id: str, user: AnyUser, db: DB, cursor: Cursor = None, limit: Limit = DEFAULT_LIMIT) -> Any:
    rows, page = page_query(db, svc.list_catalogue(_plant(user, plant_id)), cursor, limit)
    data = [
        {"code": r.code, "name": r.name, "format": r.format, "hours": float(r.hours), "subtopics": r.subtopics}
        for r in rows
    ]
    return {"data": data, "page": page}
