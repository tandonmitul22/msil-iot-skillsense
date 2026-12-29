# syntax=docker/dockerfile:1.12
#
# Skillsense frontend: React 19 + Vite build served as static files by unprivileged Nginx.
#
# Build context is the repository root (skillsense/), so paths below start at frontend/.
#   docker buildx build -f deploy/docker/frontend.Dockerfile \
#     --platform linux/amd64,linux/arm64 -t skillsense/frontend:<version> .
#
# Base images are pinned to exact versions. release.yml may pin them further by digest:
#   --build-arg NGINX_IMAGE=nginxinc/nginx-unprivileged:1.30.6-alpine-slim@sha256:<digest>

ARG NODE_IMAGE=node:22.24.0-alpine3.25
ARG NGINX_IMAGE=nginxinc/nginx-unprivileged:1.30.6-alpine-slim

# ---- build stage -------------------------------------------------------------------------
# Runs on the build machine's own platform: the output is plain HTML/JS/CSS, the same for
# every target arch, so there is no need to run npm under QEMU for arm64.
FROM --platform=$BUILDPLATFORM ${NODE_IMAGE} AS build
WORKDIR /src
ENV CI=true
COPY frontend/package.json frontend/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund
COPY frontend/ ./
# The image is the real app: api mode (sign in, data from the backend). Local mode (the in-browser prototype data)
# is for dev and the e2e store specs only; never ship it. Vite reads VITE_* from the environment over .env files.
ARG VITE_DATA_MODE=api
RUN test "$VITE_DATA_MODE" = "api" || echo "warning: building a non-api frontend image" >&2
RUN VITE_DATA_MODE="$VITE_DATA_MODE" npm run build

# ---- runtime stage -----------------------------------------------------------------------
# nginx-unprivileged runs as uid 101 and listens on 8080; it writes only to /tmp.
FROM ${NGINX_IMAGE} AS runtime
# Passed by release.yml (tag without the leading "v").
ARG VERSION=0.0.0-dev
LABEL org.opencontainers.image.title="skillsense-frontend" \
      org.opencontainers.image.version="${VERSION}"
ENV NGINX_ENTRYPOINT_QUIET_LOGS=1
# Static files stay owned by root and read-only for the nginx user.
COPY deploy/docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /src/dist/ /usr/share/nginx/html/
USER 101:101
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q --spider http://127.0.0.1:8080/healthz || exit 1
