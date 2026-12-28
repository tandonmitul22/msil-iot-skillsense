"""Inbox endpoints: notices, read receipts, activity, paper requests."""

from __future__ import annotations

import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.orm import Session

from app.auth.deps import CurrentUser, check_plant, require_roles
from app.core.db import get_session
from app.modules.approvals.shared import must_uuid
from app.modules.inbox import schemas, service

router = APIRouter(tags=["Inbox"])
DB = Annotated[Session, Depends(get_session)]
AnyUser = Annotated[CurrentUser, Depends(require_roles())]
Limit = Annotated[int, Query(ge=1, le=200)]


@router.get("/plants/{plant_id}/notices", response_model=schemas.NoticePage, operation_id="listNotices")
def list_notices(
    plant_id: uuid.UUID,
    user: AnyUser,
    db: DB,
    shop_id: uuid.UUID | None = None,
    unread: bool | None = None,
    cursor: str | None = None,
    limit: Limit = 50,
) -> dict[str, object]:
    check_plant(user, str(plant_id))
    data, page = service.list_notices(db, plant_id, must_uuid(user.user_id), shop_id, unread, cursor, limit)
    return {"data": data, "page": page}


@router.post(
    "/plants/{plant_id}/notice-read-receipts", status_code=status.HTTP_204_NO_CONTENT, operation_id="markNoticesRead"
)
def mark_read(plant_id: uuid.UUID, body: schemas.ReadReceiptInput, user: AnyUser, db: DB) -> Response:
    check_plant(user, str(plant_id))
    service.mark_read(db, must_uuid(user.user_id), body.notice_ids)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/plants/{plant_id}/activity", response_model=schemas.ActivityPage, operation_id="listActivity")
def list_activity(
    plant_id: uuid.UUID,
    user: AnyUser,
    db: DB,
    shop_id: uuid.UUID | None = None,
    cursor: str | None = None,
    limit: Limit = 50,
) -> dict[str, object]:
    check_plant(user, str(plant_id))
    data, page = service.list_activity(db, plant_id, shop_id, cursor, limit)
    return {"data": data, "page": page}


@router.get(
    "/plants/{plant_id}/paper-requests",
    response_model=schemas.PaperRequestPage,
    operation_id="listPaperRequests",
    tags=["Papers"],
)
def list_paper_requests(
    plant_id: uuid.UUID,
    user: AnyUser,
    db: DB,
    shop_id: uuid.UUID | None = None,
    status_: Annotated[Literal["open", "closed"] | None, Query(alias="status")] = None,
    cursor: str | None = None,
    limit: Limit = 50,
) -> dict[str, object]:
    check_plant(user, str(plant_id))
    data, page = service.list_paper_requests(db, plant_id, shop_id, status_, cursor, limit)
    return {"data": data, "page": page}


@router.post(
    "/plants/{plant_id}/paper-requests",
    response_model=schemas.PaperRequest,
    operation_id="requestPaper",
    tags=["Papers"],
)
def request_paper(plant_id: uuid.UUID, body: schemas.PaperRequestInput, user: AnyUser, db: DB) -> dict[str, object]:
    # x-roles: central, sadmin, cc, ct, sup, lic, sic, @evaluator. The evaluator of a batch can be anyone named
    # on it, so this endpoint accepts any signed-in user of the plant; it only notifies the paper owners.
    check_plant(user, str(plant_id))
    return service.request_paper(
        db,
        plant_id,
        must_uuid(user.user_id),
        body.shop_id,
        body.training_id,
        body.variant,
        body.station_code,
        body.batch_id,
    )
