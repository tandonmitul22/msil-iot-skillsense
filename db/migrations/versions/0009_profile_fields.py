"""HR profile fields the feed sends but had no column (wave 5b).

Revision ID: 0009_profile_fields
Revises: 0008_platform_admin
Create Date: 2026-12-29

employee_profile already holds every field the profile screen shows (0001_initial). The HR feed also sends
designation and supervisor_emp_no, which were read and dropped. Both become nullable text columns, so the real feed
fills them with no code change (docs/hr-feed.md). Hand-written, same conventions as 0001_initial.
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0009_profile_fields"
down_revision = "0008_platform_admin"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("employee_profile", sa.Column("designation", sa.Text(), nullable=True))
    op.add_column("employee_profile", sa.Column("supervisor_emp_no", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("employee_profile", "supervisor_emp_no")
    op.drop_column("employee_profile", "designation")
