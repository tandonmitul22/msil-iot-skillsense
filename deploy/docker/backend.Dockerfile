# syntax=docker/dockerfile:1.12
#
# Skillsense backend: FastAPI app on uvicorn, port 8000, plus Alembic migrations.
# The same image runs three ways in the Helm chart:
#   backend Deployment  -> default CMD (uvicorn)
#   migrate Job         -> `alembic upgrade head` in /app/db (helm hook, never at app start)
#   hr-sync CronJob     -> `python -m app.jobs.hr_sync`
#
# Build context is the repository root (skillsense/).
#   docker buildx build -f deploy/docker/backend.Dockerfile \
#     --platform linux/amd64,linux/arm64 -t skillsense/backend:<version> .
#
# Uses backend/requirements.txt (pinned, hash-locked) and the ASGI app `app.main:app`,
# which serves GET /healthz (liveness) and GET /readyz (database check).

ARG PYTHON_IMAGE=python:3.12.16-slim-trixie

# ---- build stage -------------------------------------------------------------------------
FROM ${PYTHON_IMAGE} AS build
ENV PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1
RUN python -m venv /opt/venv
ENV PATH=/opt/venv/bin:$PATH
COPY backend/requirements.txt /tmp/requirements.txt
RUN pip install --no-cache-dir --require-hashes -r /tmp/requirements.txt
COPY backend/app /app/app
COPY db/alembic.ini /app/db/alembic.ini
COPY db/migrations /app/db/migrations
# Compile once here; the runtime filesystem is read-only in Kubernetes.
RUN python -m compileall -q /app

# ---- runtime stage -----------------------------------------------------------------------
FROM ${PYTHON_IMAGE} AS runtime
# Passed by release.yml (tag without the leading "v").
ARG VERSION=0.0.0-dev
LABEL org.opencontainers.image.title="skillsense-backend" \
      org.opencontainers.image.version="${VERSION}"
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PATH=/opt/venv/bin:$PATH
RUN groupadd --system --gid 10001 app \
 && useradd --system --uid 10001 --gid 10001 --no-create-home \
      --home-dir /nonexistent --shell /usr/sbin/nologin app
# Code and venv stay owned by root: the app user can read but not change them.
COPY --from=build /opt/venv /opt/venv
COPY --from=build /app /app
WORKDIR /app
USER 10001:10001
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["python", "-c", "import sys, urllib.request; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/healthz', timeout=3).status == 200 else 1)"]
# Worker count comes from WEB_CONCURRENCY and trusted proxy IPs from FORWARDED_ALLOW_IPS
# (both read by uvicorn itself); the Helm values set them per environment.
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--no-server-header"]
