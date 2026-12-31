"""Batches tag of docs/api/openapi.yaml. Paths are relative to /api/v1.

x-roles: the role lists are checked in service.py against the caller's roles held in the batch's shop (from
the database, app.modules.org.access.authorize); '@evaluator' = the batch's named evaluator, '@step_holder' =
a holder of the pending result approval step, '@any' = any staff user of the plant, 'self' = a trainee token.
"""

from __future__ import annotations

import uuid
from collections.abc import Awaitable, Callable
from datetime import date
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Query, Request, Response, status
from sqlalchemy.orm import Session

from app.auth.deps import CurrentUser, get_current_user
from app.core.config import get_settings
from app.core.db import get_session
from app.core.errors import ProblemError
from app.modules.batches import schemas as sch
from app.modules.batches import service
from app.modules.org.schemas import Page

router = APIRouter(tags=["Batches"])

DB = Annotated[Session, Depends(get_session)]
User = Annotated[CurrentUser, Depends(get_current_user)]
Cursor = Annotated[str | None, Query(max_length=512)]
Limit = Annotated[int, Query(ge=1, le=200)]
B = "/plants/{plant_id}/batches/{batch_id}"


@router.get("/plants/{plant_id}/batches", response_model=Page[sch.Batch])
def list_batches(
    plant_id: uuid.UUID,
    session: DB,
    user: User,
    shop_id: uuid.UUID | None = None,
    training_id: uuid.UUID | None = None,
    employee_id: uuid.UUID | None = None,
    status_: Annotated[sch.BatchStatus | None, Query(alias="status")] = None,
    from_: Annotated[date | None, Query(alias="from")] = None,
    to: date | None = None,
    evaluator_id: uuid.UUID | None = None,
    cursor: Cursor = None,
    limit: Limit = 50,
) -> dict[str, Any]:
    q = {
        "shop_id": shop_id,
        "training_id": training_id,
        "employee_id": employee_id,
        "status": status_,
        "from": from_,
        "to": to,
        "evaluator_id": evaluator_id,
    }
    return service.list_batches(session, user, plant_id, q, cursor, limit)


@router.post("/plants/{plant_id}/batches", response_model=sch.Batch, status_code=status.HTTP_201_CREATED)
def create_batch(plant_id: uuid.UUID, body: sch.BatchCreate, session: DB, user: User) -> dict[str, Any]:
    return service.create_batch(session, user, plant_id, body.model_dump(mode="json", exclude_none=True))


@router.get(B, response_model=sch.Batch)
def get_batch(plant_id: uuid.UUID, batch_id: uuid.UUID, session: DB, user: User) -> dict[str, Any]:
    return service.get_batch(session, user, plant_id, batch_id)


@router.patch(B, response_model=sch.Batch)
def update_batch(
    plant_id: uuid.UUID, batch_id: uuid.UUID, body: sch.BatchPatch, session: DB, user: User
) -> dict[str, Any]:
    data = body.model_dump(mode="json", exclude_unset=True)
    if not data:
        raise ProblemError(422, "validation-failed", "Send at least one field")
    return service.update_batch(session, user, plant_id, batch_id, data)


@router.post(B + "/members", response_model=sch.Batch)
def add_members(
    plant_id: uuid.UUID, batch_id: uuid.UUID, body: sch.MembersInput, session: DB, user: User
) -> dict[str, Any]:
    return service.add_members(session, user, plant_id, batch_id, [str(e) for e in body.employee_ids])


@router.patch(B + "/members/{employee_id}", response_model=sch.Batch)
def update_member(
    plant_id: uuid.UUID,
    batch_id: uuid.UUID,
    employee_id: uuid.UUID,
    body: sch.BatchMemberPatch,
    session: DB,
    user: User,
) -> dict[str, Any]:
    data = body.model_dump(exclude_unset=True)
    if not data:
        raise ProblemError(422, "validation-failed", "Send at least one field")
    return service.update_member(session, user, plant_id, batch_id, employee_id, data)


@router.delete(B + "/members/{employee_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_member(
    plant_id: uuid.UUID, batch_id: uuid.UUID, employee_id: uuid.UUID, session: DB, user: User
) -> Response:
    service.remove_member(session, user, plant_id, batch_id, employee_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(B + "/absentee-moves", response_model=sch.Batch, status_code=status.HTTP_201_CREATED)
def move_absentees(
    plant_id: uuid.UUID, batch_id: uuid.UUID, body: sch.AbsenteeMoveInput, session: DB, user: User
) -> dict[str, Any]:
    return service.move_absentees(session, user, plant_id, batch_id, body.start_on)


@router.put(B + "/plan", response_model=sch.Batch)
def set_plan(
    plant_id: uuid.UUID, batch_id: uuid.UUID, body: sch.BatchPlanInput, session: DB, user: User
) -> dict[str, Any]:
    return service.set_plan(session, user, plant_id, batch_id, body.model_dump())


@router.put(B + "/tests", response_model=sch.Batch)
def set_tests(
    plant_id: uuid.UUID, batch_id: uuid.UUID, body: sch.BatchTestsInput, session: DB, user: User
) -> dict[str, Any]:
    return service.set_tests(session, user, plant_id, batch_id, body.model_dump())


@router.put(B + "/delivered-topics", response_model=sch.Batch)
def set_delivered(
    plant_id: uuid.UUID, batch_id: uuid.UUID, body: sch.DeliveredTopicsInput, session: DB, user: User
) -> dict[str, Any]:
    return service.set_delivered(session, user, plant_id, batch_id, body.topics)


@router.post(B + "/status-changes", response_model=sch.Batch)
def change_status(
    plant_id: uuid.UUID, batch_id: uuid.UUID, body: sch.StatusChangeInput, session: DB, user: User
) -> dict[str, Any]:
    return service.change_status(session, user, plant_id, batch_id, body.status, body.note)


@router.post(B + "/cancellation", response_model=sch.Batch)
def cancel_batch(
    plant_id: uuid.UUID, batch_id: uuid.UUID, body: sch.CancelInput, session: DB, user: User
) -> dict[str, Any]:
    return service.cancel_batch(session, user, plant_id, batch_id, body.reason)


@router.delete(B, status_code=status.HTTP_204_NO_CONTENT)
def delete_batch(plant_id: uuid.UUID, batch_id: uuid.UUID, session: DB, user: User) -> Response:
    service.delete_batch(session, user, plant_id, batch_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(B + "/start-requests", response_model=sch.ChangeResult, status_code=status.HTTP_201_CREATED)
def request_start(plant_id: uuid.UUID, batch_id: uuid.UUID, session: DB, user: User) -> dict[str, Any]:
    return service.request_start(session, user, plant_id, batch_id)


@router.post(B + "/taken-tests", response_model=sch.Batch)
def save_test(plant_id: uuid.UUID, batch_id: uuid.UUID, session: DB, user: User) -> dict[str, Any]:
    return service.save_test(session, user, plant_id, batch_id)


@router.put(B + "/manual-scores/{employee_id}", response_model=sch.Batch)
def set_manual_score(
    plant_id: uuid.UUID,
    batch_id: uuid.UUID,
    employee_id: uuid.UUID,
    body: sch.ManualScoreInput,
    session: DB,
    user: User,
) -> dict[str, Any]:
    return service.set_manual_score(session, user, plant_id, batch_id, employee_id, body.phase, body.pct)


@router.put(B + "/manual-scores/{employee_id}/subtopics/{subtopic_key}", response_model=sch.Batch)
def set_manual_subtopic(
    plant_id: uuid.UUID,
    batch_id: uuid.UUID,
    employee_id: uuid.UUID,
    subtopic_key: str,
    body: sch.SubtopicScoreInput,
    session: DB,
    user: User,
) -> dict[str, Any]:
    # shortcut: the sub-topic is addressed by its title (the batch plan and scores are keyed by title today).
    return service.set_manual_subtopic(session, user, plant_id, batch_id, employee_id, subtopic_key, body.pct)


@router.put(B + "/checks/{employee_id}/{point_key}", response_model=sch.Batch)
def set_check(
    plant_id: uuid.UUID,
    batch_id: uuid.UUID,
    employee_id: uuid.UUID,
    point_key: str,
    body: sch.CheckInput,
    session: DB,
    user: User,
) -> dict[str, Any]:
    return service.set_check(session, user, plant_id, batch_id, employee_id, point_key, body.phase, body.value)


def _upload() -> Callable[[Request], Awaitable[tuple[str | None, bytes]]]:
    async def read(request: Request) -> tuple[str | None, bytes]:
        cap = get_settings().import_max_bytes + 64 * 1024  # room for the multipart framing
        chunks: list[bytes] = []
        size = 0
        async for chunk in request.stream():
            size += len(chunk)
            if size > cap:
                raise ProblemError(422, "validation-failed", "The upload is too large")
            chunks.append(chunk)
        return request.headers.get("content-type"), b"".join(chunks)

    return read


@router.post(B + "/score-imports", response_model=sch.ScoreImportResult, status_code=status.HTTP_201_CREATED)
def import_scores(
    plant_id: uuid.UUID,
    batch_id: uuid.UUID,
    session: DB,
    user: User,
    upload: Annotated[tuple[str | None, bytes], Depends(_upload())],
) -> dict[str, Any]:
    from app.modules.people.files import parse_multipart, read_sheet  # W2-1 upload helpers (multipart, csv/xlsx)

    parts = parse_multipart(*upload)
    f = parts.get("files") or parts.get("files[]") or parts.get("file")
    if f is None:
        raise ProblemError(422, "validation-failed", "Attach the score sheet as files")
    phase_part = parts.get("phase")
    phase: Literal["pre", "test"] = (
        "pre" if phase_part and phase_part.data.decode(errors="ignore").strip() == "pre" else "test"
    )
    table = read_sheet(f.filename, f.data)
    return service.import_scores(session, user, plant_id, batch_id, table, phase)


@router.post(B + "/retests", response_model=sch.Batch)
def retest(plant_id: uuid.UUID, batch_id: uuid.UUID, body: sch.RetestInput, session: DB, user: User) -> dict[str, Any]:
    return service.retest(session, user, plant_id, batch_id, [str(e) for e in body.employee_ids])


@router.post(B + "/result-approvals", response_model=sch.Batch)
def send_results(plant_id: uuid.UUID, batch_id: uuid.UUID, session: DB, user: User) -> dict[str, Any]:
    return service.send_results(session, user, plant_id, batch_id)


@router.post(B + "/result-approvals/approve", response_model=sch.Batch)
def approve_results(
    plant_id: uuid.UUID, batch_id: uuid.UUID, body: sch.ApproveInput, session: DB, user: User
) -> dict[str, Any]:
    return service.approve_results(session, user, plant_id, batch_id, body.note)


@router.post(B + "/second-tests", response_model=sch.Batch)
def order_second_test(
    plant_id: uuid.UUID, batch_id: uuid.UUID, body: sch.NoteInput, session: DB, user: User
) -> dict[str, Any]:
    return service.order_second_test(session, user, plant_id, batch_id)


@router.put(B + "/decisions/{employee_id}", response_model=sch.Batch)
def decide(
    plant_id: uuid.UUID, batch_id: uuid.UUID, employee_id: uuid.UUID, body: sch.DecisionInput, session: DB, user: User
) -> dict[str, Any]:
    return service.decide(session, user, plant_id, batch_id, employee_id, body.choice)


@router.post("/plants/{plant_id}/retrain-batches", response_model=sch.Batch, status_code=status.HTTP_201_CREATED)
def form_retrain(plant_id: uuid.UUID, body: sch.RetrainBatchInput, session: DB, user: User) -> dict[str, Any]:
    return service.form_retrain(session, user, plant_id, body.model_dump(mode="json"))


@router.get("/plants/{plant_id}/results", response_model=Page[sch.Result])
def list_results(
    plant_id: uuid.UUID,
    session: DB,
    user: User,
    shop_id: uuid.UUID | None = None,
    employee_id: uuid.UUID | None = None,
    training_id: uuid.UUID | None = None,
    batch_id: uuid.UUID | None = None,
    cursor: Cursor = None,
    limit: Limit = 50,
) -> dict[str, Any]:
    q = {"shop_id": shop_id, "employee_id": employee_id, "training_id": training_id, "batch_id": batch_id}
    return service.list_results(session, user, plant_id, q, cursor, limit)


@router.get("/plants/{plant_id}/retrain-due", response_model=Page[sch.RetrainDue])
def list_retrain_due(
    plant_id: uuid.UUID,
    session: DB,
    user: User,
    shop_id: uuid.UUID | None = None,
    cursor: Cursor = None,
    limit: Limit = 50,
) -> dict[str, Any]:
    items = [service.retrain_due_view(d) for d in service.retrain_due(session, user, plant_id, shop_id)]
    return service.page_list(items, cursor, limit)


@router.get("/plants/{plant_id}/refreshers-due", response_model=Page[sch.RefresherDue])
def list_refreshers_due(
    plant_id: uuid.UUID,
    session: DB,
    user: User,
    shop_id: uuid.UUID | None = None,
    until: date | None = None,
    cursor: Cursor = None,
    limit: Limit = 50,
) -> dict[str, Any]:
    return service.page_list(service.refreshers_due(session, user, plant_id, shop_id, until), cursor, limit)


@router.get("/plants/{plant_id}/waiting-lists", response_model=Page[sch.WaitingList])
def list_waiting(
    plant_id: uuid.UUID,
    session: DB,
    user: User,
    shop_id: uuid.UUID | None = None,
    training_id: uuid.UUID | None = None,
    cursor: Cursor = None,
    limit: Limit = 50,
) -> dict[str, Any]:
    return service.page_list(service.waiting_lists(session, user, plant_id, shop_id, training_id), cursor, limit)


@router.get("/plants/{plant_id}/employees/{employee_id}/standing", response_model=sch.Standing, tags=["People"])
def get_employee_standing(plant_id: uuid.UUID, employee_id: uuid.UUID, session: DB, user: User) -> dict[str, Any]:
    """getEmployeeStanding (tag People; results, pathways and refreshers live here, W2-8)."""
    return service.standing(session, user, plant_id, employee_id)
