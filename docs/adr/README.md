# Architecture Decision Records

Short-form ADRs. Source: `D:\Skillsense\docs\build\build-deploy-plan.md` section 1 (28 Dec 2026).
A new decision gets the next number. A changed decision gets a new ADR that supersedes the old one; old ADRs are not rewritten.

| ADR | Title | Status |
|---|---|---|
| [0001](0001-backend-python-fastapi.md) | Backend in Python 3.12 + FastAPI, SQLAlchemy 2, Alembic | Accepted |
| [0002](0002-postgresql-16.md) | PostgreSQL 16 (one pod on EC2, Patroni on LAN) | Accepted |
| [0003](0003-keep-react-vite-ui.md) | Keep React 19 + TS + Vite UI, served by Nginx | Accepted |
| [0004](0004-monorepo.md) | Monorepo on GitHub | Accepted |
| [0005](0005-one-helm-chart.md) | One Helm chart, only values files differ | Accepted, cluster on EC2 amended by ADR-10 |
| [0006](0006-local-auth.md) | Local auth service in the backend | Accepted |
| [0007](0007-files-on-volume.md) | Files on a mounted volume | Accepted |
| [0008](0008-offline-bundle.md) | Images built once, shipped as an offline bundle | Accepted |
| [0009](0009-config-values-and-secrets.md) | Settings in one values file + Kubernetes Secrets | Accepted |
| [0010](0010-k3s-on-dev-ec2.md) | k3s air-gapped on the 1.5 GB dev EC2, MicroK8s on LAN | Accepted |
