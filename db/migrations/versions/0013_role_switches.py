"""Role switches and "reports to" (admin Roles screen).

Revision ID: 0013_role_switches
Revises: 0012_batch_cancelled
Create Date: 2026-12-29

- role.parent_id: the role this role reports to. A record only; it gives no rights.
- role_permission.cap also takes "scr:<screen>" and "fn:<function>" (app/modules/org/functions.py).
- The starter roles of every plant get the switches that match the rights they had before, and their
  usual "reports to". The lists below are a copy of functions.py on this date (a migration must not change later).
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import UUID

revision = "0013_role_switches"
down_revision = "0012_batch_cancelled"
branch_labels = None
depends_on = None

OLD_CAPS = ["trainings", "sections", "pathway", "scope", "paper.classroom", "paper.ojt", "paper.l4", "paper.wis",
            "paper.refresher", "paper.msta", "workflows", "masters", "people"]

SWITCHES: dict[str, list[str]] = {
    "central": ['fn:_set', 'scr:trainings', 'scr:pathways', 'scr:papers', 'scr:workflows', 'scr:stations', 'scr:masters', 'scr:evaluator', 'scr:overview', 'scr:employees', 'fn:trainings.create', 'fn:trainings.edit', 'fn:trainings.close', 'fn:trainings.material', 'fn:trainings.workflow', 'fn:trainings.refresher', 'fn:pathways.edit', 'fn:pathways.order', 'fn:pathways.assign', 'fn:pathways.groups', 'fn:pathways.delete', 'fn:papers.open', 'fn:papers.write', 'fn:papers.restore', 'fn:workflows.edit', 'fn:workflows.delete', 'fn:workflows.refresher', 'fn:stations.seats', 'fn:stations.ojt', 'fn:stations.level', 'fn:stations.files', 'fn:masters.categories', 'fn:masters.lists', 'fn:masters.give', 'fn:evaluator.setup', 'fn:evaluator.batch', 'fn:evaluator.scores', 'fn:evaluator.results', 'fn:evaluator.cancel', 'fn:employees.add', 'fn:employees.edit', 'fn:employees.remove', 'fn:employees.retrain', 'fn:employees.upload', 'fn:other.jobs'],
    "pctl": ['fn:_set', 'scr:trainings', 'scr:pathways', 'scr:papers', 'scr:workflows', 'scr:stations', 'scr:masters', 'scr:evaluator', 'scr:overview', 'scr:employees', 'fn:trainings.create', 'fn:trainings.edit', 'fn:trainings.close', 'fn:trainings.material', 'fn:trainings.workflow', 'fn:trainings.refresher', 'fn:pathways.edit', 'fn:pathways.order', 'fn:pathways.assign', 'fn:pathways.groups', 'fn:pathways.delete', 'fn:workflows.edit', 'fn:workflows.delete', 'fn:workflows.refresher', 'fn:stations.files', 'fn:masters.categories', 'fn:masters.lists', 'fn:masters.give', 'fn:evaluator.setup', 'fn:employees.add', 'fn:employees.edit', 'fn:employees.remove', 'fn:employees.retrain', 'fn:employees.upload', 'fn:other.jobs'],
    "vic": ['fn:_set', 'scr:trainings', 'scr:pathways', 'scr:papers', 'scr:workflows', 'scr:stations', 'scr:masters', 'scr:evaluator', 'scr:overview', 'scr:employees', 'fn:trainings.create', 'fn:trainings.edit', 'fn:trainings.close', 'fn:trainings.material', 'fn:trainings.workflow', 'fn:trainings.refresher', 'fn:pathways.edit', 'fn:pathways.order', 'fn:pathways.groups', 'fn:pathways.delete', 'fn:papers.open', 'fn:papers.write', 'fn:papers.restore', 'fn:masters.categories', 'fn:evaluator.setup'],
    "sadmin": ['fn:_set', 'scr:trainings', 'scr:pathways', 'scr:papers', 'scr:workflows', 'scr:stations', 'scr:masters', 'scr:evaluator', 'scr:overview', 'scr:employees', 'fn:trainings.create', 'fn:trainings.edit', 'fn:trainings.close', 'fn:trainings.material', 'fn:trainings.workflow', 'fn:trainings.refresher', 'fn:pathways.edit', 'fn:pathways.order', 'fn:pathways.assign', 'fn:pathways.groups', 'fn:pathways.delete', 'fn:papers.open', 'fn:papers.write', 'fn:papers.restore', 'fn:workflows.edit', 'fn:workflows.delete', 'fn:workflows.refresher', 'fn:stations.seats', 'fn:stations.ojt', 'fn:stations.level', 'fn:stations.files', 'fn:masters.categories', 'fn:masters.give', 'fn:evaluator.setup', 'fn:evaluator.batch', 'fn:evaluator.cancel', 'fn:employees.add', 'fn:employees.edit', 'fn:employees.remove', 'fn:employees.retrain', 'fn:employees.upload', 'fn:other.jobs'],
    "hr": ['fn:_set', 'scr:trainings', 'scr:pathways', 'scr:papers', 'scr:workflows', 'scr:stations', 'scr:masters', 'scr:evaluator', 'scr:overview', 'scr:employees', 'fn:papers.open', 'fn:papers.write', 'fn:papers.restore', 'fn:employees.add', 'fn:employees.edit', 'fn:employees.remove', 'fn:employees.retrain', 'fn:employees.upload', 'fn:other.jobs'],
    "emr": ['fn:_set', 'scr:trainings', 'scr:pathways', 'scr:papers', 'scr:workflows', 'scr:stations', 'scr:masters', 'scr:evaluator', 'scr:overview', 'scr:employees'],
    "cc": ['fn:_set', 'scr:trainings', 'scr:pathways', 'scr:papers', 'scr:workflows', 'scr:stations', 'scr:masters', 'scr:evaluator', 'scr:overview', 'scr:employees', 'fn:trainings.refresher', 'fn:pathways.order', 'fn:papers.open', 'fn:papers.write', 'fn:papers.restore', 'fn:evaluator.batch', 'fn:evaluator.scores', 'fn:evaluator.results', 'fn:evaluator.cancel', 'fn:employees.add', 'fn:employees.edit', 'fn:employees.remove', 'fn:employees.retrain', 'fn:employees.upload'],
    "ct": ['fn:_set', 'scr:trainings', 'scr:pathways', 'scr:papers', 'scr:workflows', 'scr:stations', 'scr:masters', 'scr:evaluator', 'scr:overview', 'scr:employees', 'fn:trainings.material', 'fn:pathways.order', 'fn:papers.open', 'fn:papers.write', 'fn:papers.restore', 'fn:evaluator.batch', 'fn:evaluator.scores', 'fn:evaluator.results', 'fn:evaluator.cancel'],
    "sic": ['fn:_set', 'scr:trainings', 'scr:pathways', 'scr:papers', 'scr:workflows', 'scr:stations', 'scr:masters', 'scr:evaluator', 'scr:overview', 'scr:employees', 'fn:stations.seats', 'fn:stations.ojt', 'fn:evaluator.batch', 'fn:evaluator.cancel'],
    "lic": ['fn:_set', 'scr:trainings', 'scr:pathways', 'scr:papers', 'scr:workflows', 'scr:stations', 'scr:masters', 'scr:evaluator', 'scr:overview', 'scr:employees', 'fn:papers.open', 'fn:papers.write', 'fn:papers.restore', 'fn:stations.seats', 'fn:stations.ojt', 'fn:stations.level', 'fn:evaluator.batch', 'fn:evaluator.scores', 'fn:evaluator.results', 'fn:evaluator.cancel', 'fn:employees.add', 'fn:employees.edit', 'fn:employees.remove', 'fn:employees.retrain', 'fn:employees.upload'],
    "sup": ['fn:_set', 'scr:trainings', 'scr:pathways', 'scr:papers', 'scr:workflows', 'scr:stations', 'scr:masters', 'scr:evaluator', 'scr:overview', 'scr:employees', 'fn:papers.open', 'fn:papers.write', 'fn:papers.restore', 'fn:stations.seats', 'fn:stations.ojt', 'fn:stations.level', 'fn:evaluator.batch', 'fn:evaluator.scores', 'fn:evaluator.results', 'fn:evaluator.cancel', 'fn:employees.add', 'fn:employees.edit', 'fn:employees.remove', 'fn:employees.retrain', 'fn:employees.upload'],
    "mgr": ['fn:_set', 'scr:trainings', 'scr:pathways', 'scr:papers', 'scr:workflows', 'scr:stations', 'scr:masters', 'scr:evaluator', 'scr:overview', 'scr:employees', 'fn:papers.open', 'fn:stations.seats', 'fn:stations.ojt', 'fn:employees.retrain'],
    "qic": ['fn:_set', 'scr:trainings', 'scr:pathways', 'scr:papers', 'scr:workflows', 'scr:stations', 'scr:masters', 'scr:evaluator', 'scr:overview', 'scr:employees', 'fn:papers.open', 'fn:papers.write', 'fn:papers.restore'],
    "qaqs": ['fn:_set', 'scr:trainings', 'scr:pathways', 'scr:papers', 'scr:workflows', 'scr:stations', 'scr:masters', 'scr:evaluator', 'scr:overview', 'scr:employees'],
    "safety": ['fn:_set', 'scr:trainings', 'scr:pathways', 'scr:papers', 'scr:workflows', 'scr:stations', 'scr:masters', 'scr:evaluator', 'scr:overview', 'scr:employees'],
    "dpm": ['fn:_set', 'scr:trainings', 'scr:pathways', 'scr:papers', 'scr:workflows', 'scr:stations', 'scr:masters', 'scr:evaluator', 'scr:overview', 'scr:employees'],
    "tm": ['fn:_set', 'scr:trainings', 'scr:pathways', 'scr:papers', 'scr:workflows', 'scr:stations', 'scr:masters', 'scr:evaluator', 'scr:overview', 'scr:employees', 'fn:trainings.workflow', 'fn:papers.open', 'fn:workflows.edit', 'fn:workflows.delete', 'fn:workflows.refresher'],
    "idtr": ['fn:_set', 'scr:trainings', 'scr:pathways', 'scr:papers', 'scr:workflows', 'scr:stations', 'scr:masters', 'scr:evaluator', 'scr:overview', 'scr:employees'],
}

PARENTS: dict[str, str] = {'hr': 'central', 'qaqs': 'central', 'pctl': 'central', 'tm': 'central', 'vic': 'central', 'emr': 'pctl', 'safety': 'pctl', 'dpm': 'pctl', 'sadmin': 'pctl', 'mgr': 'sadmin', 'sup': 'mgr', 'sic': 'mgr', 'qic': 'mgr', 'cc': 'mgr', 'lic': 'sup', 'ct': 'cc'}


def _old() -> str:
    return "cap IN (" + ", ".join("'" + c + "'" for c in OLD_CAPS) + ")"


def upgrade() -> None:
    op.add_column("role", sa.Column("parent_id", UUID(as_uuid=True), sa.ForeignKey("role.id", ondelete="SET NULL"), nullable=True))
    op.drop_constraint("ck_role_permission_cap", "role_permission", type_="check")
    op.create_check_constraint("ck_role_permission_cap", "role_permission", _old() + " OR cap LIKE 'fn:%' OR cap LIKE 'scr:%'")
    bind = op.get_bind()
    for code, caps in SWITCHES.items():
        for cap in caps:
            bind.execute(
                sa.text(
                    "INSERT INTO role_permission (plant_id, role_id, cap) "
                    "SELECT r.plant_id, r.id, :cap FROM role r WHERE r.code = :code AND r.deleted_at IS NULL "
                    "ON CONFLICT (role_id, cap) DO NOTHING"
                ),
                {"cap": cap, "code": code},
            )
    for child, parent in PARENTS.items():
        bind.execute(
            sa.text(
                "UPDATE role c SET parent_id = p.id FROM role p WHERE c.code = :c AND p.code = :p "
                "AND c.plant_id = p.plant_id AND c.deleted_at IS NULL AND p.deleted_at IS NULL"
            ),
            {"c": child, "p": parent},
        )


def downgrade() -> None:
    op.execute("DELETE FROM role_permission WHERE cap LIKE 'fn:%' OR cap LIKE 'scr:%'")
    op.drop_constraint("ck_role_permission_cap", "role_permission", type_="check")
    op.create_check_constraint("ck_role_permission_cap", "role_permission", _old())
    op.drop_column("role", "parent_id")
