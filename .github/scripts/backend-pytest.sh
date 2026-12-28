#!/usr/bin/env bash
# backend-pytest.sh - run the whole backend test suite against PostgreSQL in CI.
#
# Each folder under backend/tests/ (and the top-level test files) runs in its own pytest
# process with its own fresh database. The wave 2 test packages prepare their database in
# different ways (alembic upgrade head, db/schema.sql + one migration, an already migrated
# and seeded database), and read DATABASE_URL or SKILLSENSE_TEST_DATABASE_URL, so they
# cannot share one database or one process. Both variables point at the fresh database.
# Folders in PREMIGRATE get `alembic upgrade head` before their run.
#
# A database test that skips for lack of a database fails the run: in CI every suite must
# really run.
#
# Env: DATABASE_URL (required, the CI postgres service; its user may create databases),
#      PREMIGRATE (default "stations masters"), JUNIT_DIR (default out/junit, from the repo root).
# Exit: 0 all passed, 1 a folder failed or skipped its database tests, 2 usage.
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL must point at the CI PostgreSQL service}"
PREMIGRATE="${PREMIGRATE:-stations masters}"
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
JUNIT_DIR="${JUNIT_DIR:-${REPO}/out/junit}"
LOG_DIR="${REPO}/out/pytest-logs"
mkdir -p "$JUNIT_DIR" "$LOG_DIR"
cd "${REPO}/backend"

base="${DATABASE_URL%/*}"
[[ "$base" == *://* && "$base" != "$DATABASE_URL" ]] || { echo "DATABASE_URL has no database part: cannot derive per-folder URLs" >&2; exit 2; }

recreate_db() {   # name
  python - "$DATABASE_URL" "$1" <<'PY'
import sys

import psycopg

url, name = sys.argv[1], sys.argv[2]
url = url.replace("postgresql+psycopg://", "postgresql://", 1)
with psycopg.connect(url, autocommit=True) as conn:
    conn.execute(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')
    conn.execute(f'CREATE DATABASE "{name}"')
PY
}

declare -a groups=()
shopt -s nullglob
top=(tests/test_*.py)
[[ ${#top[@]} -gt 0 ]] && groups+=("_top")
for d in tests/*/; do
  d="${d%/}"; d="${d#tests/}"
  [[ "$d" == __pycache__ ]] && continue
  files=("tests/$d"/test_*.py "tests/$d"/*_test.py)
  [[ ${#files[@]} -gt 0 ]] && groups+=("$d")
done
shopt -u nullglob
[[ ${#groups[@]} -gt 0 ]] || { echo "no test folders found under backend/tests" >&2; exit 2; }

declare -a failed=()
for g in "${groups[@]}"; do
  [[ "$g" =~ ^[A-Za-z0-9_]+$ ]] || { echo "unexpected test folder name: $g" >&2; failed+=("$g"); continue; }
  db="t_${g,,}"
  url="${base}/${db}"
  if [[ "$g" == _top ]]; then targets=("${top[@]}"); else targets=("tests/$g"); fi
  echo "::group::pytest ${targets[*]} (database ${db})"
  recreate_db "$db"
  if [[ " ${PREMIGRATE} " == *" ${g} "* ]]; then
    echo "alembic upgrade head on ${db}"
    ( cd ../db && DATABASE_URL="$url" alembic upgrade head )
  fi
  log="${LOG_DIR}/${g}.log"
  set +e
  DATABASE_URL="$url" SKILLSENSE_TEST_DATABASE_URL="$url" TEST_DB_REVISION=head \
    python -m pytest "${targets[@]}" -rs -p no:cacheprovider --junitxml="${JUNIT_DIR}/${g}.xml" 2>&1 | tee "$log"
  rc="${PIPESTATUS[0]}"
  set -e
  echo "::endgroup::"
  case "$rc" in
    0) ;;
    5) echo "::warning::${g}: no tests collected" ;;
    *) echo "::error::${g}: pytest exit ${rc}"; failed+=("$g") ;;
  esac
  # Skip reasons the fixtures use when they find no database.
  if grep -E '^SKIPPED' "$log" | grep -qiE 'DATABASE_URL|PostgreSQL|pgserver'; then
    echo "::error::${g}: database tests were skipped in CI (see the SKIPPED lines above)"
    [[ " ${failed[*]-} " == *" ${g} "* ]] || failed+=("$g")
  fi
done

if [[ ${#failed[@]} -gt 0 ]]; then
  echo "failed: ${failed[*]}" >&2
  exit 1
fi
echo "all ${#groups[@]} test groups passed: ${groups[*]}"
