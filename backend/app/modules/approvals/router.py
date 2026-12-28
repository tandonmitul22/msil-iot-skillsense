"""Approval queue endpoints. Requests are created by the submit endpoints of trainings, pathways, papers, ..."""

from __future__ import annotations

import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.orm import Session

from app.auth.deps import CurrentUser, check_plant, require_roles
from app.core.db import get_session
from app.modules.approvals import schemas, service
from app.modules.approvals.models import ApprovalRequest

router = APIRouter(tags=["Approvals"])
DB = Annotated[Session, Depends(get_session)]
AnyUser = Annotated[CurrentUser, Depends(require_roles())]
Limit = Annotated[int, Query(ge=1, le=200)]


def _actor(db: Session, user: CurrentUser, plant_id: uuid.UUID) -> service.Actor:
    check_plant(user, str(plant_id))
    return service.actor_for(db, user.user_id, user.roles)


def _out(db: Session, req: ApprovalRequest, actor: service.Actor) -> dict[str, object]:
    return service.request_out(db, req, actor.user_id)


@router.get(
    "/plants/{plant_id}/approval-requests",
    response_model=schemas.ApprovalRequestPage,
    operation_id="listApprovalRequests",
)
def list_requests(
    plant_id: uuid.UUID,
    user: AnyUser,
    db: DB,
    shop_id: uuid.UUID | None = None,
    status_: Annotated[Literal["pending", "approved", "sent-back", "withdrawn"] | None, Query(alias="status")] = None,
    kind: schemas.ApiKind | None = None,
    waiting_for_me: bool = False,
    submitted_by_me: bool = False,
    cursor: str | None = None,
    limit: Limit = 50,
) -> dict[str, object]:
    actor = _actor(db, user, plant_id)
    data, page = service.list_requests(
        db, plant_id, actor, shop_id, status_, kind, waiting_for_me, submitted_by_me, cursor, limit
    )
    return {"data": data, "page": page}


@router.get(
    "/plants/{plant_id}/approval-requests/{request_id}",
    response_model=schemas.ApprovalRequest,
    operation_id="getApprovalRequest",
)
def get_request(plant_id: uuid.UUID, request_id: uuid.UUID, user: AnyUser, db: DB) -> dict[str, object]:
    actor = _actor(db, user, plant_id)
    return _out(db, service.get_request(db, plant_id, request_id), actor)


# x-roles central + @step_holder: whether the caller holds the step is checked in the service (can_act).
@router.post(
    "/plants/{plant_id}/approval-requests/{request_id}/approve",
    response_model=schemas.ApprovalRequest,
    operation_id="approveRequest",
)
def approve(
    plant_id: uuid.UUID, request_id: uuid.UUID, body: schemas.ApproveInput, user: AnyUser, db: DB
) -> dict[str, object]:
    actor = _actor(db, user, plant_id)
    return _out(db, service.approve(db, plant_id, request_id, actor, body.note), actor)


@router.post(
    "/plants/{plant_id}/approval-requests/{request_id}/send-back",
    response_model=schemas.ApprovalRequest,
    operation_id="sendBackRequest",
)
def send_back(
    plant_id: uuid.UUID, request_id: uuid.UUID, body: schemas.NoteInput, user: AnyUser, db: DB
) -> dict[str, object]:
    actor = _actor(db, user, plant_id)
    return _out(db, service.send_back(db, plant_id, request_id, actor, body.note), actor)


@router.post(
    "/plants/{plant_id}/approval-requests/{request_id}/withdraw",
    response_model=schemas.ApprovalRequest,
    operation_id="withdrawRequest",
)
def withdraw(plant_id: uuid.UUID, request_id: uuid.UUID, user: AnyUser, db: DB) -> dict[str, object]:
    actor = _actor(db, user, plant_id)
    return _out(db, service.withdraw(db, plant_id, request_id, actor), actor)


@router.post(
    "/plants/{plant_id}/approval-requests/{request_id}/comments",
    response_model=schemas.Comment,
    status_code=status.HTTP_201_CREATED,
    operation_id="commentRequest",
)
def comment(
    plant_id: uuid.UUID, request_id: uuid.UUID, body: schemas.CommentInput, user: AnyUser, db: DB
) -> dict[str, object]:
    actor = _actor(db, user, plant_id)
    return service.comment(db, plant_id, request_id, actor, body.text)


@router.get(
    "/plants/{plant_id}/submission-previews", response_model=schemas.SubmissionPreview, operation_id="previewSubmission"
)
def preview(
    plant_id: uuid.UUID,
    user: AnyUser,
    db: DB,
    kind: Literal["training", "pathway", "paper", "assessment", "pathway_delete"],
    document_id: Annotated[list[uuid.UUID], Query()],
    paper_id: Annotated[list[uuid.UUID] | None, Query()] = None,
) -> dict[str, object]:
    actor = _actor(db, user, plant_id)
    return service.preview(db, plant_id, actor, kind, document_id, paper_id or [])
