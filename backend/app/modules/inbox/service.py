"""Notices, paper requests and the activity log (port of store/notices.ts and core.ts logActivity).

Other modules write here through `log_activity`, `notify_users`, `notify_roles`,
`request_paper` and `close_paper_requests` (W2-4 calls the last one when a paper goes live).
"""

from __future__ import annotations

import uuid
from typing import Any
from urllib.parse import quote

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.modules.approvals import org
from app.modules.approvals.shared import decode_cursor, encode_cursor, must_uuid, not_found, page_query, utcnow
from app.modules.inbox.models import Activity, Notice, NoticeRecipient


# ---------------------------------------------------------------- activity
def log_activity(
    session: Session,
    plant_id: uuid.UUID,
    shop_id: uuid.UUID,
    by_name: str,
    verb: str,
    what: str,
    link: str | None = None,
    by: uuid.UUID | None = None,
) -> Activity:
    row = Activity(
        plant_id=plant_id, shop_id=shop_id, by_name=by_name, verb=verb, what=what, link_to=link, created_by=by
    )
    session.add(row)
    return row


def activity_out(a: Activity) -> dict[str, Any]:
    return {
        "id": a.id,
        "plant_id": a.plant_id,
        "shop_id": a.shop_id,
        "at": a.created_at,
        "by": a.by_name,
        "verb": a.verb,
        "what": a.what,
        "link": a.link_to,
    }


def list_activity(
    session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID | None, cursor: str | None, limit: int
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    stmt = select(Activity).where(Activity.plant_id == plant_id)
    if shop_id is not None:
        stmt = stmt.where(Activity.shop_id == shop_id)
    rows, page = page_query(session, stmt.order_by(Activity.created_at.desc(), Activity.id), cursor, limit)
    return [activity_out(a) for a in rows], page


# ---------------------------------------------------------------- notices
def notify_users(
    session: Session,
    plant_id: uuid.UUID,
    shop_id: uuid.UUID,
    user_ids: list[uuid.UUID],
    title: str,
    link: str,
    sub: str | None = None,
    kind: str = "info",
    sent_by: str | None = None,
    paper_key: str | None = None,
) -> Notice | None:
    """One notice for a set of people. Nobody to tell: no notice (notices.ts notifyRoles)."""
    people = list(dict.fromkeys(user_ids))
    if not people:
        return None
    n = Notice(
        plant_id=plant_id,
        shop_id=shop_id,
        kind=kind,
        title=title,
        sub=sub,
        link_to=link,
        sent_by=sent_by,
        paper_key=paper_key,
    )
    session.add(n)
    session.flush()
    for uid in people:
        session.add(NoticeRecipient(plant_id=plant_id, notice_id=n.id, user_id=uid))
    return n


def notify_roles(
    session: Session,
    plant_id: uuid.UUID,
    shop_id: uuid.UUID,
    role_codes: list[str],
    title: str,
    link: str,
    sub: str | None = None,
) -> Notice | None:
    """'Notify someone': everyone holding these roles in the shop gets the notice."""
    people: list[uuid.UUID] = []
    for code in dict.fromkeys(role_codes):
        people += org.people_for_role(session, plant_id, code, shop_id)
    return notify_users(session, plant_id, shop_id, people, title, link, sub)


def _notice_out(n: Notice, read_at: Any) -> dict[str, Any]:
    return {
        "id": n.id,
        "plant_id": n.plant_id,
        "shop_id": n.shop_id,
        "kind": n.kind,
        "title": n.title,
        "sub": n.sub,
        "link": n.link_to,
        "at": n.updated_at if n.kind == "paper" else n.created_at,
        "by": n.sent_by,
        "paper_key": n.paper_key,
        # A paper request closes by itself when the paper is live; then it is history too.
        "read": read_at is not None or n.closed_at is not None,
    }


def list_notices(
    session: Session,
    plant_id: uuid.UUID,
    user_id: uuid.UUID,
    shop_id: uuid.UUID | None,
    unread: bool | None,
    cursor: str | None,
    limit: int,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    stmt = (
        select(Notice, NoticeRecipient.read_at)
        .join(NoticeRecipient, NoticeRecipient.notice_id == Notice.id)
        .where(Notice.plant_id == plant_id, NoticeRecipient.user_id == user_id)
    )
    if shop_id is not None:
        stmt = stmt.where(Notice.shop_id == shop_id)
    if unread:
        stmt = stmt.where(NoticeRecipient.read_at.is_(None), Notice.closed_at.is_(None))
    stmt = stmt.order_by(Notice.created_at.desc(), Notice.id)
    start = decode_cursor(cursor)
    rows = list(session.execute(stmt.offset(start).limit(limit + 1)))
    more = len(rows) > limit
    page = {"next_cursor": encode_cursor(start + limit) if more else None, "has_more": more}
    return [_notice_out(n, read_at) for n, read_at in rows[:limit]], page


def mark_read(session: Session, user_id: uuid.UUID, notice_ids: list[uuid.UUID]) -> int:
    """Marks the caller's copies read. Notices of other people are ignored, not an error."""
    if not notice_ids:
        return 0
    res = session.execute(
        update(NoticeRecipient)
        .where(
            NoticeRecipient.user_id == user_id,
            NoticeRecipient.notice_id.in_(notice_ids),
            NoticeRecipient.read_at.is_(None),
        )
        .values(read_at=utcnow())
    )
    return int(getattr(res, "rowcount", 0) or 0)


# ---------------------------------------------------------------- paper requests
def paper_key(shop_id: uuid.UUID, training_code: str, station_code: str | None, variant: str) -> str:
    """papers.ts paperKey: `<shop>#<training code>#<station>#<variant>` (pathwayKey slot = the shop)."""
    return f"{shop_id}#{training_code}#{station_code or ''}#{variant}"


def add_asker(names: str | None, name: str) -> str:
    """A second ask adds the name once (notices.ts requestPaper)."""
    seen = [n for n in (names or "").split(", ") if n]
    if name not in seen:
        seen.append(name)
    return ", ".join(seen)


def owner_cap(paper_type: str, variant: str, is_refresher_training: bool) -> str:
    """papers.ts ownerCap: refresher papers belong to the classroom coordinator's cap."""
    return "paper.refresher" if variant == "refresher" or is_refresher_training else f"paper.{paper_type}"


def _paper_request_out(n: Notice, owners: list[uuid.UUID]) -> dict[str, Any]:
    return {
        "id": n.id,
        "plant_id": n.plant_id,
        "paper_key": n.paper_key or "",
        "shop_id": n.shop_id,
        "training_id": n.training_id,
        "asked_by": [x for x in (n.sent_by or "").split(", ") if x],
        "owner_user_ids": owners,
        "batch_id": n.batch_id,
        "status": "closed" if n.closed_at else "open",
        "at": n.updated_at,
    }


def _owners_of(session: Session, n: Notice) -> list[uuid.UUID]:
    return list(session.scalars(select(NoticeRecipient.user_id).where(NoticeRecipient.notice_id == n.id)))


def request_paper(
    session: Session,
    plant_id: uuid.UUID,
    user_id: uuid.UUID,
    shop_id: uuid.UUID,
    training_id: uuid.UUID,
    variant: str,
    station_code: str | None,
    batch_id: uuid.UUID | None,
) -> dict[str, Any]:
    """Ask the paper owners to write a missing paper. One open request per paper; a second ask adds the name."""
    from app.modules.trainings import service as trainings  # lazy: trainings imports approvals, which imports inbox

    org.shop_row(session, plant_id, shop_id)
    t = trainings.get_header(session, plant_id, training_id)
    content = trainings.working_content(session, t)
    if content is None:
        raise not_found("training")
    me = org.user_name(session, user_id)
    key = paper_key(shop_id, t.code, station_code, variant)
    open_one = session.scalar(
        select(Notice).where(
            Notice.plant_id == plant_id, Notice.kind == "paper", Notice.paper_key == key, Notice.closed_at.is_(None)
        )
    )
    if open_one is not None:
        open_one.sent_by = add_asker(open_one.sent_by, me)
        open_one.updated_at = utcnow()
        session.flush()
        return _paper_request_out(open_one, _owners_of(session, open_one))
    cap = owner_cap(str(content.get("paper_type") or "classroom"), variant, bool(content.get("refresher_of_id")))
    owners: list[uuid.UUID] = []
    for code in org.roles_with_cap(session, plant_id, cap):
        owners += [p for p in org.people_for_role(session, plant_id, code, shop_id) if p != user_id]
    owners = list(dict.fromkeys(owners))
    n = Notice(
        plant_id=plant_id,
        shop_id=shop_id,
        kind="paper",
        title=f"Write the paper for {content.get('name')}",
        sub="Needed for its batch" if batch_id else "Needed before its test",
        link_to=f"/papers/{quote(key, safe='')}",
        sent_by=me,
        paper_key=key,
        created_by=user_id,
    )
    n.training_id = training_id
    n.batch_id = batch_id
    session.add(n)
    session.flush()
    for uid in owners:
        session.add(NoticeRecipient(plant_id=plant_id, notice_id=n.id, user_id=uid))
    session.flush()
    return _paper_request_out(n, owners)


def close_paper_requests(session: Session, plant_id: uuid.UUID, key: str) -> int:
    """The paper is live: its ask closes (moves to History). Called by the papers module."""
    res = session.execute(
        update(Notice)
        .where(Notice.plant_id == plant_id, Notice.kind == "paper", Notice.paper_key == key, Notice.closed_at.is_(None))
        .values(closed_at=utcnow())
    )
    return int(getattr(res, "rowcount", 0) or 0)


def list_paper_requests(
    session: Session, plant_id: uuid.UUID, shop_id: uuid.UUID | None, status: str | None, cursor: str | None, limit: int
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    stmt = select(Notice).where(Notice.plant_id == plant_id, Notice.kind == "paper")
    if shop_id is not None:
        stmt = stmt.where(Notice.shop_id == shop_id)
    if status == "open":
        stmt = stmt.where(Notice.closed_at.is_(None))
    elif status == "closed":
        stmt = stmt.where(Notice.closed_at.is_not(None))
    rows, page = page_query(session, stmt.order_by(Notice.created_at.desc(), Notice.id), cursor, limit)
    return [_paper_request_out(n, _owners_of(session, n)) for n in rows], page


def as_ids(values: list[str]) -> list[uuid.UUID]:
    return [must_uuid(v) for v in values]
