"""Alembic environment for Skillsense (stub, W1-A).

Migrations are hand-written (no autogenerate), so target_metadata stays None.
W2 backend chunks may point target_metadata at backend/app/models Base.metadata later
for `alembic check`, but new migrations stay hand-written.

The URL comes from the DATABASE_URL environment variable only; nothing secret is in Git.
Offline mode (`alembic upgrade head --sql`) needs no database and no URL.
"""

from __future__ import annotations

import os
from logging.config import fileConfig

from alembic import context
from sqlalchemy import engine_from_config, pool

config = context.config
if config.config_file_name is not None:
    fileConfig(config.config_file_name)

target_metadata = None

OFFLINE_URL = "postgresql://offline/skillsense"  # dialect only; never connects


def _url() -> str:
    url = os.environ.get("DATABASE_URL")
    if not url:
        raise RuntimeError("DATABASE_URL is not set (use a Kubernetes Secret or a local env var)")
    return url


def run_migrations_offline() -> None:
    context.configure(
        url=os.environ.get("DATABASE_URL", OFFLINE_URL),
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
        transaction_per_migration=True,
    )
    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    section = config.get_section(config.config_ini_section, {})
    section["sqlalchemy.url"] = _url()
    connectable = engine_from_config(section, prefix="sqlalchemy.", poolclass=pool.NullPool)
    with connectable.connect() as connection:
        context.configure(connection=connection, target_metadata=target_metadata, transaction_per_migration=True)
        with context.begin_transaction():
            context.run_migrations()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
