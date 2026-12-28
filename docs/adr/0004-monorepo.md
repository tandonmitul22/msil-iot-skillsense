# ADR-4: Monorepo on GitHub

- Status: Accepted
- Date: 2026-12-28

## Context
UI, API, migrations and deploy files change together, and plants install one offline bundle per release.

## Decision
One GitHub repository with `frontend/`, `backend/`, `db/`, `deploy/`, `tests/` and `docs/`. One version tag (`vX.Y.Z`) builds and ships everything.

## Consequences
- No version drift between parts; one tag maps to one bundle.
- CI runs per folder in separate jobs, so a UI-only change still runs backend checks (acceptable at this size).

## Alternative not taken
One repository per part: version drift.
