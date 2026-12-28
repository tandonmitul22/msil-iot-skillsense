# ADR-1: Backend in Python 3.12 + FastAPI, SQLAlchemy 2, Alembic

- Status: Accepted
- Date: 2026-12-28

## Context
The prototype keeps all data in the browser. A real backend is needed. MSIL modules and the on-prem ProCheck service are written in Python, and the IoT CoE team supports Python.

## Decision
Build the backend in Python 3.12 with FastAPI. Use SQLAlchemy 2 for data access and Alembic for numbered, hand-written migrations (`db/migrations`). Test with pytest; lint with ruff; type-check with mypy (strict).

## Consequences
- Fits the MSIL norm, so CoE can maintain it.
- Two languages in the repo (TypeScript UI, Python API); types are shared through the OpenAPI contract (`docs/api/openapi.yaml`), not code.

## Alternative not taken
Node/NestJS: one language with the UI, but off the MSIL norm.
