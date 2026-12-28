"""Workflow endpoints: approval workflows and templates, per-shop setup, refresher flow and tasks."""

from __future__ import annotations

import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.orm import Session

from app.auth.deps import CurrentUser, check_plant, require_roles
from app.core.db import get_session
from app.modules.approvals.schemas import ApproveInput
from app.modules.approvals.service import Actor, actor_for
from app.modules.workflows import schemas, service

router = APIRouter(tags=["Workflows"])
DB = Annotated[Session, Depends(get_session)]
AnyUser = Annotated[CurrentUser, Depends(require_roles())]
Editor = Annotated[CurrentUser, Depends(require_roles("central", "pctl", "sadmin", "tm"))]
Limit = Annotated[int, Query(ge=1, le=200)]


def _actor(db: Session, user: CurrentUser, plant_id: uuid.UUID) -> Actor:
    check_plant(user, str(plant_id))
    return actor_for(db, user.user_id, user.roles)


@router.get("/plants/{plant_id}/workflows", response_model=schemas.WorkflowPage, operation_id="listWorkflows")
def list_workflows(
    plant_id: uuid.UUID,
    user: AnyUser,
    db: DB,
    shop_id: uuid.UUID | None = None,
    use: schemas.Use | None = None,
    cursor: str | None = None,
    limit: Limit = 50,
) -> dict[str, object]:
    check_plant(user, str(plant_id))
    data, page = service.list_workflows(db, plant_id, shop_id, use, cursor, limit)
    return {"data": data, "page": page}


@router.post(
    "/plants/{plant_id}/workflows",
    response_model=schemas.Workflow,
    status_code=status.HTTP_201_CREATED,
    operation_id="createWorkflow",
)
def create_workflow(plant_id: uuid.UUID, body: schemas.WorkflowInput, user: Editor, db: DB) -> dict[str, object]:
    actor = _actor(db, user, plant_id)
    w = service.create_workflow(
        db, plant_id, actor, body.model_dump(mode="json", exclude_none=True) | {"shop_id": body.shop_id}
    )
    return service.workflow_out(db, w)


@router.get("/plants/{plant_id}/workflows/{workflow_id}", response_model=schemas.Workflow, operation_id="getWorkflow")
def get_workflow(plant_id: uuid.UUID, workflow_id: uuid.UUID, user: AnyUser, db: DB) -> dict[str, object]:
    check_plant(user, str(plant_id))
    return service.workflow_out(db, service.get_workflow(db, plant_id, workflow_id))


@router.put("/plants/{plant_id}/workflows/{workflow_id}", response_model=schemas.Workflow, operation_id="saveWorkflow")
def save_workflow(
    plant_id: uuid.UUID, workflow_id: uuid.UUID, body: schemas.WorkflowInput, user: Editor, db: DB
) -> dict[str, object]:
    actor = _actor(db, user, plant_id)
    w = service.save_workflow(db, plant_id, workflow_id, actor, body.model_dump(mode="json", exclude_none=True))
    return service.workflow_out(db, w)


@router.delete(
    "/plants/{plant_id}/workflows/{workflow_id}", status_code=status.HTTP_204_NO_CONTENT, operation_id="deleteWorkflow"
)
def delete_workflow(plant_id: uuid.UUID, workflow_id: uuid.UUID, user: Editor, db: DB) -> Response:
    actor = _actor(db, user, plant_id)
    service.delete_workflow(db, plant_id, workflow_id, actor)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.put(
    "/plants/{plant_id}/shops/{shop_id}/single-workflows/{use}",
    response_model=schemas.Workflow,
    operation_id="ensureShopWorkflow",
    responses={201: {"model": schemas.Workflow}},
)
def ensure_single(
    plant_id: uuid.UUID, shop_id: uuid.UUID, use: schemas.Use, user: Editor, db: DB, response: Response
) -> dict[str, object]:
    actor = _actor(db, user, plant_id)
    w, created = service.ensure_single(db, plant_id, actor, use, shop_id)
    response.status_code = status.HTTP_201_CREATED if created else status.HTTP_200_OK
    return service.workflow_out(db, w)


@router.get(
    "/plants/{plant_id}/shops/{shop_id}/workflow-setup",
    response_model=schemas.WorkflowSetup,
    operation_id="getWorkflowSetup",
)
def get_setup(plant_id: uuid.UUID, shop_id: uuid.UUID, user: AnyUser, db: DB) -> dict[str, object]:
    check_plant(user, str(plant_id))
    from app.modules.approvals import org

    org.shop_row(db, plant_id, shop_id)
    return service.setup_of(db, plant_id, shop_id)


@router.put(
    "/plants/{plant_id}/shops/{shop_id}/workflow-setup",
    response_model=schemas.WorkflowSetup,
    operation_id="setWorkflowSetup",
)
def set_setup(
    plant_id: uuid.UUID, shop_id: uuid.UUID, body: schemas.WorkflowSetup, user: Editor, db: DB
) -> dict[str, object]:
    actor = _actor(db, user, plant_id)
    return service.set_setup(db, plant_id, actor, shop_id, body.done, body.on.model_dump(exclude_none=True))


@router.get(
    "/plants/{plant_id}/shops/{shop_id}/refresher-flow",
    response_model=schemas.RefresherFlow,
    operation_id="getRefresherFlow",
)
def get_flow(plant_id: uuid.UUID, shop_id: uuid.UUID, user: AnyUser, db: DB) -> dict[str, object]:
    check_plant(user, str(plant_id))
    return service.get_flow(db, plant_id, shop_id)


@router.put(
    "/plants/{plant_id}/shops/{shop_id}/refresher-flow",
    response_model=schemas.RefresherFlow,
    operation_id="setRefresherFlow",
)
def set_flow(
    plant_id: uuid.UUID, shop_id: uuid.UUID, body: schemas.RefresherFlow, user: Editor, db: DB
) -> dict[str, object]:
    actor = _actor(db, user, plant_id)
    return service.set_flow(db, plant_id, actor, shop_id, body.model_dump(mode="json"))


@router.delete(
    "/plants/{plant_id}/shops/{shop_id}/refresher-flow",
    status_code=status.HTTP_204_NO_CONTENT,
    operation_id="deleteRefresherFlow",
)
def delete_flow(plant_id: uuid.UUID, shop_id: uuid.UUID, user: Editor, db: DB) -> Response:
    actor = _actor(db, user, plant_id)
    service.delete_flow(db, plant_id, actor, shop_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get(
    "/plants/{plant_id}/refresher-tasks", response_model=schemas.RefresherTaskPage, operation_id="listRefresherTasks"
)
def list_tasks(
    plant_id: uuid.UUID,
    user: AnyUser,
    db: DB,
    shop_id: uuid.UUID | None = None,
    mine: bool = False,
    status_: Annotated[Literal["open", "done", "auto"] | None, Query(alias="status")] = None,
    cursor: str | None = None,
    limit: Limit = 50,
) -> dict[str, object]:
    check_plant(user, str(plant_id))
    data, page = service.list_tasks(db, plant_id, uuid.UUID(user.user_id), shop_id, mine, status_, cursor, limit)
    return {"data": data, "page": page}


@router.post(
    "/plants/{plant_id}/refresher-tasks/{task_id}/review",
    response_model=schemas.RefresherTask,
    operation_id="reviewRefresherTask",
)
def review_task(
    plant_id: uuid.UUID, task_id: uuid.UUID, body: ApproveInput, user: AnyUser, db: DB
) -> dict[str, object]:
    actor = _actor(db, user, plant_id)
    return service.review_task(db, plant_id, actor, task_id, body.note)
