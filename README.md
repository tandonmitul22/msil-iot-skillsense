# Skillsense

Training, pathway and assessment configurator for MSIL plants. One monorepo: React UI, FastAPI backend, PostgreSQL, one Helm chart, offline install bundle.
Runs on a dev EC2 (k3s, arm64) now and on the plant LAN (MicroK8s, amd64) later with the same chart. Decisions: [docs/adr](docs/adr/README.md).

## Layout

| Path | What |
|---|---|
| `frontend/` | React 19 + TypeScript + Vite UI (from the prototype) |
| `backend/` | Python 3.12 FastAPI API and local auth (`app/`, `tests/`) |
| `db/` | Alembic migrations (`db/migrations`) and seed data |
| `deploy/docker/` | `frontend.Dockerfile`, `backend.Dockerfile` |
| `deploy/helm/skillsense/` | The one Helm chart; `deploy/values-ec2.yaml`, `deploy/values-lan.yaml` |
| `deploy/bootstrap/`, `deploy/offline/` | Host bootstrap; `make-bundle.sh`, `install-bundle.sh` |
| `tests/` | Playwright e2e, k6 load |
| `docs/` | `adr/`, `api/`, `schema/`, `runbooks/` |
| `.github/workflows/` | `ci.yml`, `security.yml`, `release.yml` |

## Local development

Frontend (Node 22):

```
cd frontend
npm ci
npm run dev
```

Backend (Python 3.12):

```
cd backend
python -m venv .venv
.venv/Scripts/python -m pip install --require-hashes -r requirements-dev.txt   # Linux/macOS: .venv/bin/python
.venv/Scripts/python -m pip install --no-deps -e .
.venv/Scripts/python -m pytest
.venv/Scripts/python -m uvicorn app.main:app --reload
```

Configuration comes only from environment variables (see `backend/app/core/config.py`): `DATABASE_URL`, `JWT_SECRET`, and `SKILLSENSE_*`. Never commit a `.env` file.

Change a backend dependency: edit `backend/pyproject.toml`, then regenerate both locks:

```
cd backend
uv pip compile pyproject.toml --universal --python-version 3.12 --generate-hashes --no-header -o requirements.txt
uv pip compile pyproject.toml --extra dev --universal --python-version 3.12 --generate-hashes --no-header -o requirements-dev.txt
```

## CI

- `ci.yml` (PR, push to main): frontend typecheck + build; backend ruff, mypy, pytest against a Postgres 16 service; Alembic upgrade / downgrade / upgrade; `helm lint` + `helm template` per values file.
- `security.yml` (PR, push to main, weekly): gitleaks, Trivy filesystem scan, pip-audit, npm audit; SonarQube runs only when the `SONAR_TOKEN` and `SONAR_HOST_URL` secrets are set.
- `release.yml` (tag `v*`): per-arch images (amd64, arm64) with buildx, `docker save` to tar, Trivy image scan, `helm package`, `deploy/offline/make-bundle.sh` per architecture, bundle uploaded to the GitHub release.

## Release

```
git tag v0.1.0
git push origin v0.1.0
```

Rollback on a cluster: `helm rollback skillsense <revision> -n skillsense`.
