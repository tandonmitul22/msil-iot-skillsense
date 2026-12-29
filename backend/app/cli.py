"""Server commands. Run in the backend pod: python -m app.cli <command>

create-admin --login <login> --name <name>
    Makes a platform admin for the developer admin page (#/admin). The password is read from stdin (one line;
    asked twice when stdin is a terminal), never from the command line, so it stays out of shell history and
    the process list. Needs DATABASE_URL.
"""

from __future__ import annotations

import argparse
import getpass
import sys
from collections.abc import Sequence
from typing import TextIO

from sqlalchemy.orm import sessionmaker

from app.core.db import get_engine
from app.modules.admin.auth import create_admin


def read_password(stdin: TextIO) -> str:
    if stdin.isatty():
        first = getpass.getpass("Password (12+ characters): ")
        if getpass.getpass("Same password again: ") != first:
            raise ValueError("the two passwords differ")
        return first
    return stdin.readline().rstrip("\r\n")


def _create_admin(args: argparse.Namespace, stdin: TextIO) -> int:
    try:
        password = read_password(stdin)
        factory = sessionmaker(bind=get_engine(), expire_on_commit=False)
        with factory() as session:
            admin = create_admin(session, args.login, args.name, password)
            session.commit()
    except ValueError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    print(f"platform admin {admin.login} created ({admin.id})")
    return 0


def main(argv: Sequence[str] | None = None, stdin: TextIO | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m app.cli", description="Skillsense server commands.")
    sub = parser.add_subparsers(dest="command", required=True)
    ca = sub.add_parser("create-admin", help="make a platform admin (password from stdin)")
    ca.add_argument("--login", required=True)
    ca.add_argument("--name", required=True)
    args = parser.parse_args(argv)
    if args.command == "create-admin":
        return _create_admin(args, stdin or sys.stdin)
    return 2  # pragma: no cover - argparse refuses unknown commands


if __name__ == "__main__":
    sys.exit(main())
