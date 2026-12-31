"""Pathway trainings: no more "Conditional" (issue 16). Old ones become Optional.

Revision ID: 0014_no_conditional
Revises: 0013_role_switches
Create Date: 2026-12-30
"""

from __future__ import annotations

from alembic import op

revision = "0014_no_conditional"
down_revision = "0013_role_switches"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("UPDATE pathway_item SET req = 'Optional' WHERE req = 'Conditional'")
    op.execute("""UPDATE pathway SET draft = replace(draft::text, '"req": "Conditional"', '"req": "Optional"')::jsonb WHERE draft::text LIKE '%"Conditional"%'""")
    op.drop_constraint("ck_pathway_item_req", "pathway_item", type_="check")
    op.create_check_constraint("ck_pathway_item_req", "pathway_item", "req IN ('Mandatory', 'Optional')")


def downgrade() -> None:
    op.drop_constraint("ck_pathway_item_req", "pathway_item", type_="check")
    op.create_check_constraint("ck_pathway_item_req", "pathway_item", "req IN ('Mandatory', 'Optional', 'Conditional')")
