# ADR-9: All settings in one values file + Kubernetes Secrets

- Status: Accepted
- Date: 2026-12-28

## Context
The move from EC2 to LAN must be a configuration change. Nothing secret may be in Git.

## Decision
Every non-secret setting lives in the environment's values file. Secrets (database password, JWT signing key) live in Kubernetes Secrets created at install time and are referenced by name from the chart. The backend reads all configuration from environment variables (`backend/app/core/config.py`).

## Consequences
- Moving to LAN = one values file + one set of Secrets.
- Secret rotation is a runbook step, not a code change.
- CI scans every push for leaked secrets (gitleaks, Trivy secret scanner).

## Alternative not taken
Env files in the repository: leak risk.
