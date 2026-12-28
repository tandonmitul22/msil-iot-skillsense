"""Pathway endpoints (openapi tag Pathways)."""

from __future__ import annotations

import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Header, Query, Response, status
from fastapi import Path as PathParam
from sqlalchemy.orm import Session

from app.auth.deps import CurrentUser, check_plant, require_roles
from app.core.db import get_session
from app.modules.approvals.service import Actor, actor_for
from app.modules.approvals.shared import page_list
from app.modules.pathways import schemas, service
from app.modules.pathways.models import Pathway

router = APIRouter(tags=["Pathways"])
DB = Annotated[Session, Depends(get_session)]
AnyUser = Annotated[CurrentUser, Depends(require_roles())]
Editor = Annotated[CurrentUser, Depends(require_roles("central", "pctl", "vic", "sadmin"))]
Scoper = Annotated[CurrentUser, Depends(require_roles("central", "pctl", "sadmin"))]
Sequencer = Annotated[CurrentUser, Depends(require_roles("central", "pctl", "vic", "sadmin", "cc", "ct"))]
Limit = Annotated[int, Query(ge=1, le=200)]
IfMatch = Annotated[str | None, Header(alias="If-Match")]


def _actor(db: Session, user: CurrentUser, plant_id: uuid.UUID) -> Actor:
    check_plant(user, str(plant_id))
    return actor_for(db, user.user_id, user.roles)


def _doc(db: Session, p: Pathway, response: Response | None = None) -> dict[str, Any]:
    out = service.document_out(db, p)
    if response is not None:
        response.headers["ETag"] = out["meta"]["etag"]
    return out


def _content(body: schemas.PathwayContent) -> dict[str, Any]:
    return body.model_dump(mode="json")


@router.get("/plants/{plant_id}/pathways", response_model=schemas.PathwayPage, operation_id="listPathways")
def list_pathways(
    plant_id: uuid.UUID,
    user: AnyUser,
    db: DB,
    shop_id: uuid.UUID | None = None,
    category_id: uuid.UUID | None = None,
    state: str | None = None,
    pathway_group_id: uuid.UUID | None = None,
    cursor: str | None = None,
    limit: Limit = 50,
) -> dict[str, object]:
    check_plant(user, str(plant_id))
    data, page = service.list_pathways(db, plant_id, shop_id, category_id, state, pathway_group_id, cursor, limit)
    return {"data": data, "page": page}


@router.post(
    "/plants/{plant_id}/pathways",
    response_model=schemas.PathwayDocument,
    status_code=status.HTTP_201_CREATED,
    operation_id="createPathway",
)
def create_pathway(
    plant_id: uuid.UUID, body: schemas.PathwayCreate, user: Editor, db: DB, response: Response
) -> dict[str, Any]:
    actor = _actor(db, user, plant_id)
    return _doc(db, service.create_pathway(db, plant_id, actor, _content(body.content)), response)


@router.get(
    "/plants/{plant_id}/pathways/{pathway_id}", response_model=schemas.PathwayDocument, operation_id="getPathway"
)
def get_pathway(
    plant_id: uuid.UUID, pathway_id: uuid.UUID, user: AnyUser, db: DB, response: Response
) -> dict[str, Any]:
    check_plant(user, str(plant_id))
    return _doc(db, service.get_header(db, plant_id, pathway_id), response)


@router.patch(
    "/plants/{plant_id}/pathways/{pathway_id}", response_model=schemas.PathwayDocument, operation_id="rekeyPathway"
)
def rekey(
    plant_id: uuid.UUID,
    pathway_id: uuid.UUID,
    body: schemas.PathwayPatch,
    user: Scoper,
    db: DB,
    response: Response,
    if_match: IfMatch = None,
) -> dict[str, Any]:
    actor = _actor(db, user, plant_id)
    return _doc(
        db, service.rekey(db, plant_id, actor, pathway_id, body.scope.model_dump(mode="json"), if_match), response
    )


@router.delete(
    "/plants/{plant_id}/pathways/{pathway_id}", response_model=schemas.ChangeResult, operation_id="deletePathway"
)
def delete_pathway(plant_id: uuid.UUID, pathway_id: uuid.UUID, user: Editor, db: DB) -> dict[str, Any]:
    actor = _actor(db, user, plant_id)
    return service.delete_pathway(db, plant_id, actor, pathway_id)


@router.put(
    "/plants/{plant_id}/pathways/{pathway_id}/draft",
    response_model=schemas.PathwayDocument,
    operation_id="savePathwayDraft",
)
def save_draft(
    plant_id: uuid.UUID,
    pathway_id: uuid.UUID,
    body: schemas.PathwayContent,
    user: Editor,
    db: DB,
    response: Response,
    if_match: IfMatch = None,
) -> dict[str, Any]:
    actor = _actor(db, user, plant_id)
    return _doc(db, service.save_draft(db, plant_id, actor, pathway_id, _content(body), if_match), response)


@router.delete(
    "/plants/{plant_id}/pathways/{pathway_id}/draft",
    status_code=status.HTTP_204_NO_CONTENT,
    operation_id="discardPathwayDraft",
)
def discard_draft(
    plant_id: uuid.UUID, pathway_id: uuid.UUID, user: Editor, db: DB, if_match: IfMatch = None
) -> Response:
    actor = _actor(db, user, plant_id)
    service.discard_draft(db, plant_id, actor, pathway_id, if_match)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/plants/{plant_id}/pathways/{pathway_id}/draft/restore",
    response_model=schemas.PathwayDocument,
    status_code=status.HTTP_201_CREATED,
    operation_id="restorePathwayVersion",
)
def restore(
    plant_id: uuid.UUID, pathway_id: uuid.UUID, body: schemas.RestoreInput, user: Editor, db: DB, response: Response
) -> dict[str, Any]:
    actor = _actor(db, user, plant_id)
    return _doc(db, service.restore(db, plant_id, actor, pathway_id, body.version, body.minor), response)


@router.post(
    "/plants/{plant_id}/pathways/{pathway_id}/sequence-changes",
    response_model=schemas.PathwayDocument,
    operation_id="changePathwaySequence",
)
def sequence(
    plant_id: uuid.UUID,
    pathway_id: uuid.UUID,
    body: schemas.SequenceChangeInput,
    user: Sequencer,
    db: DB,
    response: Response,
    if_match: IfMatch = None,
) -> dict[str, Any]:
    actor = _actor(db, user, plant_id)
    items = [i.model_dump(mode="json") for i in body.items]
    return _doc(db, service.sequence_change(db, plant_id, actor, pathway_id, items, body.note, if_match), response)


@router.post(
    "/plants/{plant_id}/pathways/{pathway_id}/submissions",
    response_model=schemas.ChangeResult,
    status_code=status.HTTP_201_CREATED,
    operation_id="submitPathway",
)
def submit(
    plant_id: uuid.UUID, pathway_id: uuid.UUID, body: schemas.PathwaySubmissionInput, user: Editor, db: DB
) -> dict[str, Any]:
    actor = _actor(db, user, plant_id)
    req = service.submit(db, plant_id, actor, pathway_id, body.note, body.paper_ids or [])
    return {
        "status": "pending" if req.status == "pending" else "done",
        "approval_request_id": req.id,
        "resource_id": pathway_id,
    }


@router.get(
    "/plants/{plant_id}/pathways/{pathway_id}/versions",
    response_model=schemas.VersionPage,
    operation_id="listPathwayVersions",
)
def list_versions(
    plant_id: uuid.UUID, pathway_id: uuid.UUID, user: AnyUser, db: DB, cursor: str | None = None, limit: Limit = 50
) -> dict[str, object]:
    check_plant(user, str(plant_id))
    data, page = service.list_versions(db, plant_id, pathway_id, cursor, limit)
    return {"data": data, "page": page}


@router.get(
    "/plants/{plant_id}/pathways/{pathway_id}/versions/{version}",
    response_model=schemas.PathwayContent,
    operation_id="getPathwayVersion",
)
def get_version(
    plant_id: uuid.UUID, pathway_id: uuid.UUID, version: Annotated[int, PathParam(ge=1)], user: AnyUser, db: DB
) -> dict[str, Any]:
    check_plant(user, str(plant_id))
    return service.version_content(db, plant_id, pathway_id, version)


@router.put(
    "/plants/{plant_id}/pathways/{pathway_id}/group",
    response_model=schemas.PathwayDocument,
    operation_id="placePathway",
)
def place(
    plant_id: uuid.UUID, pathway_id: uuid.UUID, body: schemas.PathwayGroupPlacement, user: Editor, db: DB
) -> dict[str, Any]:
    check_plant(user, str(plant_id))
    return _doc(db, service.place(db, plant_id, pathway_id, body.pathway_group_id))


@router.get(
    "/plants/{plant_id}/pathways/{pathway_id}/copy-preview",
    response_model=schemas.CopyPreview,
    operation_id="previewPathwayCopy",
)
def copy_preview(
    plant_id: uuid.UUID, pathway_id: uuid.UUID, shop_id: uuid.UUID, user: Editor, db: DB
) -> dict[str, Any]:
    check_plant(user, str(plant_id))
    return service.copy_preview(db, plant_id, pathway_id, shop_id)


@router.post(
    "/plants/{plant_id}/pathways/{pathway_id}/copies",
    response_model=schemas.PathwayCopyResult,
    status_code=status.HTTP_201_CREATED,
    operation_id="copyPathway",
)
def copy(
    plant_id: uuid.UUID, pathway_id: uuid.UUID, body: schemas.PathwayCopyInput, user: Editor, db: DB
) -> dict[str, Any]:
    actor = _actor(db, user, plant_id)
    return service.copy(db, plant_id, actor, pathway_id, body.scope.model_dump(mode="json"))


@router.get(
    "/plants/{plant_id}/pathway-summaries",
    response_model=schemas.PathwaySummaryPage,
    operation_id="listPathwaySummaries",
)
def summaries(
    plant_id: uuid.UUID,
    user: AnyUser,
    db: DB,
    shop_id: uuid.UUID | None = None,
    cursor: str | None = None,
    limit: Limit = 50,
) -> dict[str, object]:
    check_plant(user, str(plant_id))
    data, page = page_list(service.summaries(db, plant_id, shop_id), cursor, limit)
    return {"data": data, "page": page}


@router.get("/plants/{plant_id}/pathway-library", response_model=schemas.LibraryPage, operation_id="listPathwayLibrary")
def library(
    plant_id: uuid.UUID, user: AnyUser, db: DB, cursor: str | None = None, limit: Limit = 50
) -> dict[str, object]:
    check_plant(user, str(plant_id))
    data, page = page_list(service.library(db, plant_id), cursor, limit)
    return {"data": data, "page": page}


@router.get(
    "/plants/{plant_id}/pathway-groups", response_model=schemas.PathwayGroupPage, operation_id="listPathwayGroups"
)
def list_groups(
    plant_id: uuid.UUID,
    user: AnyUser,
    db: DB,
    shop_id: uuid.UUID | None = None,
    cursor: str | None = None,
    limit: Limit = 50,
) -> dict[str, object]:
    check_plant(user, str(plant_id))
    data, page = service.list_groups(db, plant_id, shop_id, cursor, limit)
    return {"data": data, "page": page}


@router.post(
    "/plants/{plant_id}/pathway-groups",
    response_model=schemas.PathwayGroup,
    status_code=status.HTTP_201_CREATED,
    operation_id="createPathwayGroup",
)
def add_group(plant_id: uuid.UUID, body: schemas.PathwayGroupInput, user: Editor, db: DB) -> dict[str, Any]:
    actor = _actor(db, user, plant_id)
    return service.group_out(service.add_group(db, plant_id, actor, body.shop_id, body.name))


@router.patch(
    "/plants/{plant_id}/pathway-groups/{pathway_group_id}",
    response_model=schemas.PathwayGroup,
    operation_id="renamePathwayGroup",
)
def rename_group(
    plant_id: uuid.UUID, pathway_group_id: uuid.UUID, body: schemas.PathwayGroupPatch, user: Editor, db: DB
) -> dict[str, Any]:
    check_plant(user, str(plant_id))
    return service.group_out(service.rename_group(db, plant_id, pathway_group_id, body.name))


@router.delete(
    "/plants/{plant_id}/pathway-groups/{pathway_group_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    operation_id="deletePathwayGroup",
)
def remove_group(plant_id: uuid.UUID, pathway_group_id: uuid.UUID, user: Editor, db: DB) -> Response:
    actor = _actor(db, user, plant_id)
    service.remove_group(db, plant_id, actor, pathway_group_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get(
    "/plants/{plant_id}/missing-pathways", response_model=schemas.MissingPathwayPage, operation_id="listMissingPathways"
)
def list_missing(
    plant_id: uuid.UUID,
    user: AnyUser,
    db: DB,
    shop_id: uuid.UUID | None = None,
    cursor: str | None = None,
    limit: Limit = 50,
) -> dict[str, object]:
    check_plant(user, str(plant_id))
    data, page = service.list_missing(db, plant_id, shop_id, cursor, limit)
    return {"data": data, "page": page}


@router.post(
    "/plants/{plant_id}/missing-pathways/{missing_pathway_id}/assignments",
    response_model=schemas.MissingPathway,
    operation_id="assignPathway",
)
def assign(
    plant_id: uuid.UUID, missing_pathway_id: uuid.UUID, body: schemas.MissingAssignmentInput, user: Scoper, db: DB
) -> dict[str, Any]:
    actor = _actor(db, user, plant_id)
    return service.missing_out(
        db, service.assign(db, plant_id, actor, missing_pathway_id, body.employee_ids, body.category_id)
    )


@router.get("/plants/{plant_id}/gate-queue", response_model=schemas.GateQueuePage, operation_id="listGateQueue")
def gate_queue(
    plant_id: uuid.UUID,
    user: AnyUser,
    db: DB,
    shop_id: uuid.UUID | None = None,
    mine: bool = False,
    cursor: str | None = None,
    limit: Limit = 50,
) -> dict[str, object]:
    actor = _actor(db, user, plant_id)
    data, page = page_list(service.gate_queue(db, plant_id, actor, shop_id, mine), cursor, limit)
    return {"data": data, "page": page}


@router.get("/plants/{plant_id}/gate-passes", response_model=schemas.GatePassPage, operation_id="listGatePasses")
def list_passes(
    plant_id: uuid.UUID,
    user: AnyUser,
    db: DB,
    employee_id: uuid.UUID | None = None,
    pathway_id: uuid.UUID | None = None,
    cursor: str | None = None,
    limit: Limit = 50,
) -> dict[str, object]:
    check_plant(user, str(plant_id))
    data, page = service.list_passes(db, plant_id, employee_id, pathway_id, cursor, limit)
    return {"data": data, "page": page}


# x-roles central + @gate_decider: the decider of the stage is checked in the service.
@router.post(
    "/plants/{plant_id}/gate-passes",
    response_model=list[schemas.GatePass],
    status_code=status.HTTP_201_CREATED,
    operation_id="approveGate",
)
def approve_gate(plant_id: uuid.UUID, body: schemas.GatePassInput, user: AnyUser, db: DB) -> list[dict[str, Any]]:
    actor = _actor(db, user, plant_id)
    return [
        service.pass_out(g)
        for g in service.approve_gate(
            db, plant_id, actor, body.pathway_id, body.stage_key, body.employee_ids, body.note
        )
    ]
