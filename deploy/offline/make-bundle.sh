#!/usr/bin/env bash
# make-bundle.sh - build the Skillsense offline bundle (CI / any Linux box with internet).
#
# Output: <out>/skillsense-bundle-<version>[-<variant>]-<arch>.tar.gz  and  .tar.gz.sha256
#
# Bundle layout (top folder = skillsense-bundle-<version>-<arch>/):
#   VERSION            key=value facts (version, arch, git sha, k3s, helm, created)
#   SHA256SUMS         sha256sum -c list of every other file
#   images/*.tar       app + third-party container images for <arch> (docker save / OCI archives)
#   chart/*.tgz        packaged Helm chart
#   values/*.yaml      values-ec2.yaml, values-lan.yaml
#   deps/...           pinned third-party files, same paths as deploy/offline/deps.lock "dest"
#   deps/deps.lock     the lock the deps were checked against
#   deps/microk8s/     (optional) microk8s + core20 + snapd snaps/asserts, microk8s-images.tar
#   bootstrap/*.sh     install-k3s-airgap.sh, install-bundle.sh, install-microk8s-offline.sh
#   runbooks/*.md      copy of docs/runbooks for reading on the box
#
# Examples:
#   # CI: images already saved by the build job, deps fetched and verified here
#   deploy/offline/make-bundle.sh --version 0.1.0 --arch arm64 --images-dir out/images/arm64 --fetch-deps
#   # release.yml style: settings from the environment; with CI=true deps are fetched and any chart
#   # image no tar carries (postgres) is pulled + saved
#   VERSION=v0.1.0 ARCH=arm64 IMAGES_DIR=out/images-arm64 CHART_DIR=out/chart OUT_DIR=out/bundle deploy/offline/make-bundle.sh
#   # Pull + save the images the chart references (needs docker + helm)
#   deploy/offline/make-bundle.sh --version 0.1.0 --arch amd64 --images-from-chart --fetch-deps --no-k3s --with-microk8s
#   # LAN bundle (release.yml): MicroK8s snaps + add-on images instead of k3s, amd64 runner, CI=true
#   deploy/offline/make-bundle.sh --version v0.1.0 --arch amd64 --variant lan --no-k3s --with-microk8s-images --strict ...
#
# Exit codes: 0 ok, 1 error, 2 usage.
set -euo pipefail
IFS=$'\n\t'

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"

# Defaults may come from the environment, which is how .github/workflows/release.yml calls this
# script (VERSION, ARCH, IMAGES_DIR, CHART_DIR, OUT_DIR). Flags win over the environment.
VERSION="${VERSION:-}"
ARCH="${ARCH:-}"
IMAGES_DIR="${IMAGES_DIR:-}"
declare -a IMAGE_REFS=()
IMAGES_FROM_CHART=0
CHART="${REPO_ROOT}/deploy/helm/skillsense"
VALUES_DIR="${REPO_ROOT}/deploy"
# CHART_DIR: a folder holding one packaged chart .tgz and (optionally) values-*.yaml.
if [[ -n "${CHART_DIR:-}" ]]; then
  shopt -s nullglob; _c=("${CHART_DIR}"/*.tgz); _v=("${CHART_DIR}"/values-*.yaml); shopt -u nullglob
  [[ ${#_c[@]} -eq 1 ]] && CHART="${_c[0]}"
  [[ ${#_v[@]} -gt 0 ]] && VALUES_DIR="$CHART_DIR"
fi
DEPS_DIR="${DEPS_DIR:-}"
FETCH_DEPS=0
# In CI: download deps and pull any chart image that no tar carries (e.g. postgres).
PULL_MISSING=0
if [[ "${CI:-}" == "true" ]]; then PULL_MISSING=1; fi
NO_K3S=0
WITH_MICROK8S=0
WITH_MICROK8S_IMAGES=0
MICROK8S_CHANNEL="1.30/stable"
OUT_DIR="${OUT_DIR:-${REPO_ROOT}/out}"
LOCK_FILE="${SCRIPT_DIR}/deps.lock"
STRICT=0
VARIANT="${VARIANT:-}"

log()  { printf '[make-bundle] %s\n' "$*" >&2; }
warn() { printf '[make-bundle] WARN: %s\n' "$*" >&2; }
die()  { printf '[make-bundle] ERROR: %s\n' "$*" >&2; exit 1; }

usage() {
  cat >&2 <<'EOF'
Usage: make-bundle.sh --version V --arch arm64|amd64 [options]
  --images-dir DIR        copy every *.tar in DIR into images/ (already saved for this arch)
  --image REF             docker pull --platform linux/<arch> REF and save it (repeatable)
  --images-from-chart     pull + save every image the chart renders with the values files
  --chart PATH            chart folder or packaged .tgz (default deploy/helm/skillsense)
  --values-dir DIR        folder holding values-*.yaml (default deploy/)
  --deps-dir DIR          cache made by fetch-deps.ps1 (same layout as deps.lock "dest")
  --fetch-deps            download deps from deps.lock into a temp cache instead (needs curl)
  --no-k3s                leave out k3s binary + airgap images (LAN bundle)
  --with-microk8s         add microk8s (channel 1.30/stable), core20, snapd via `snap download`
                          (host arch must equal --arch)
  --with-microk8s-images  ALSO install microk8s on THIS host, enable dns ingress hostpath-storage
                          and export its images. Ephemeral CI runner only.
  --out DIR               output folder (default out/)
  --pull-missing          pull + save chart images that no tar carries (default when CI=true)
  --no-pull-missing       never pull; only warn (or fail with --strict)
  --strict                fail (not warn) when a chart image is missing from images/
  --lock FILE             deps lock to use (default deploy/offline/deps.lock)
  --variant NAME          extra name part, e.g. lan -> skillsense-bundle-<version>-lan-<arch>
EOF
  exit 2
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --version) VERSION="${2:?}"; shift 2 ;;
    --arch) ARCH="${2:?}"; shift 2 ;;
    --images-dir) IMAGES_DIR="${2:?}"; shift 2 ;;
    --image) IMAGE_REFS+=("${2:?}"); shift 2 ;;
    --images-from-chart) IMAGES_FROM_CHART=1; shift ;;
    --chart) CHART="${2:?}"; shift 2 ;;
    --values-dir) VALUES_DIR="${2:?}"; shift 2 ;;
    --deps-dir) DEPS_DIR="${2:?}"; shift 2 ;;
    --fetch-deps) FETCH_DEPS=1; shift ;;
    --no-k3s) NO_K3S=1; shift ;;
    --with-microk8s) WITH_MICROK8S=1; shift ;;
    --with-microk8s-images) WITH_MICROK8S=1; WITH_MICROK8S_IMAGES=1; shift ;;
    --out) OUT_DIR="${2:?}"; shift 2 ;;
    --strict) STRICT=1; shift ;;
    --pull-missing) PULL_MISSING=1; shift ;;
    --no-pull-missing) PULL_MISSING=0; shift ;;
    --lock) LOCK_FILE="${2:?}"; shift 2 ;;
    --variant) VARIANT="${2:?}"; shift 2 ;;
    -h|--help) usage ;;
    *) warn "unknown argument: $1"; usage ;;
  esac
done

[[ -n "$VERSION" ]] || usage
[[ "$VERSION" =~ ^[0-9A-Za-z][0-9A-Za-z._+-]*$ ]] || die "version '$VERSION' has characters not allowed in a file name"
[[ "$ARCH" == "arm64" || "$ARCH" == "amd64" ]] || die "--arch must be arm64 or amd64"
[[ -z "$VARIANT" || "$VARIANT" =~ ^[a-z0-9]+$ ]] || die "--variant must be lower-case letters and digits"
if [[ -z "$DEPS_DIR" && "$FETCH_DEPS" == 0 && "${CI:-}" == "true" ]]; then FETCH_DEPS=1; fi
[[ -n "$DEPS_DIR" || "$FETCH_DEPS" == 1 ]] || die "give --deps-dir (fetch-deps.ps1 cache) or --fetch-deps"
[[ -f "$LOCK_FILE" ]] || die "lock file missing: $LOCK_FILE"
for t in sha256sum tar gzip find sort; do command -v "$t" >/dev/null || die "missing tool: $t"; done

NAME="skillsense-bundle-${VERSION}${VARIANT:+-$VARIANT}-${ARCH}"
mkdir -p "$OUT_DIR"
OUT_DIR="$(cd "$OUT_DIR" && pwd)"
STAGE="${OUT_DIR}/${NAME}"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# Only ever delete our own staging folder, and only when it looks like one.
if [[ -e "$STAGE" ]]; then
  [[ "$(basename "$STAGE")" == skillsense-bundle-* ]] || die "refusing to clear $STAGE"
  rm -rf -- "$STAGE"
fi
mkdir -p "$STAGE"/{images,chart,values,deps,bootstrap,runbooks}

# --- helpers -------------------------------------------------------------------------------------

# Normalise an image reference so "docker.io/library/postgres:16" == "postgres:16".
norm_ref() {
  local r="$1"
  r="${r#docker.io/}"; r="${r#index.docker.io/}"; r="${r#library/}"
  [[ "$r" == *@* || "${r##*/}" == *:* ]] || r="${r}:latest"
  printf '%s\n' "$r"
}

safe_name() { printf '%s' "$1" | tr '/:@' '___'; }

values_files() { find "$VALUES_DIR" -maxdepth 1 -type f -name 'values-*.yaml' | sort; }

# Every image: value the chart renders, across all values files, one per line, sorted.
# Returns non-zero when a render fails, so a broken chart never yields a silently short list.
chart_image_refs() {
  if ! command -v helm >/dev/null; then
    [[ "$STRICT" == 1 ]] && { warn "helm not found; --strict needs it to list chart images"; return 1; }
    warn "helm not found; cannot list chart images"; return 0
  fi
  local f out
  while IFS= read -r f; do
    out="$(helm template skillsense "$CHART" -n skillsense -f "$f")" || { warn "helm template failed with $f"; return 1; }
    sed -n -E 's/^[[:space:]-]*image:[[:space:]]*"?([^"[:space:]]+)"?.*$/\1/p' <<<"$out"
  done < <(values_files)
}
chart_images_to() { chart_image_refs > "${WORK}/chart-images.raw" || die "could not list the chart's images"; sort -u "${WORK}/chart-images.raw" > "$1"; }

# CPU architecture of every image in a docker-save tar (manifest.json -> config blob).
# OCI-only archives (no manifest.json) print nothing.
tar_image_archs() {
  local t="$1" cfg
  tar -tf "$t" manifest.json >/dev/null 2>&1 || return 0
  while IFS= read -r cfg; do
    [[ -n "$cfg" ]] || continue
    tar -xOf "$t" "$cfg" | grep -o '"architecture":"[^"]*"' | head -n1 | cut -d'"' -f4 || true
  done < <(tar -xOf "$t" manifest.json | grep -o '"Config":"[^"]*"' | cut -d'"' -f4)
}

# RepoTags inside a docker-save tar, or io.containerd.image.name annotations in an OCI archive.
tar_image_refs() {
  local t="$1"
  if tar -tf "$t" manifest.json >/dev/null 2>&1; then
    tar -xOf "$t" manifest.json | tr ',[]{}' '\n\n\n\n\n' | sed -n -E 's/^[[:space:]]*"([^"]+:[^"]+)"[[:space:]]*$/\1/p' | grep -v -E '^(Config|Layers|RepoTags)' || true
  fi
  if tar -tf "$t" index.json >/dev/null 2>&1; then
    tar -xOf "$t" index.json | tr ',{}' '\n\n\n' \
      | sed -n -E 's/.*"io\.containerd\.image\.name"[[:space:]]*:[[:space:]]*"([^"]+)".*/\1/p' || true
  fi
}

pull_and_save() {
  local ref="$1" out
  command -v docker >/dev/null || die "docker is needed to pull $ref"
  out="${STAGE}/images/$(safe_name "$ref").tar"
  log "pull + save ${ref} (linux/${ARCH})"
  docker pull --quiet --platform "linux/${ARCH}" "$ref" >/dev/null
  # --platform on save needs Docker 27.3+; older engines save the single pulled platform anyway.
  docker image save --platform "linux/${ARCH}" -o "$out" "$ref" 2>/dev/null || docker image save -o "$out" "$ref"
}

# Read deps.lock rows: arch sha256 dest url
lock_rows() { grep -v -E '^[[:space:]]*(#|$)' "$LOCK_FILE" | awk 'NF==4 {print $1"\t"$2"\t"$3"\t"$4}'; }

# --- 1. images -----------------------------------------------------------------------------------
if [[ -n "$IMAGES_DIR" ]]; then
  [[ -d "$IMAGES_DIR" ]] || die "images dir not found: $IMAGES_DIR"
  shopt -s nullglob
  tars=("$IMAGES_DIR"/*.tar)
  shopt -u nullglob
  [[ ${#tars[@]} -gt 0 ]] || die "no *.tar in $IMAGES_DIR"
  for t in "${tars[@]}"; do log "image tar $(basename "$t")"; cp -- "$t" "${STAGE}/images/"; done
fi
for ref in "${IMAGE_REFS[@]+"${IMAGE_REFS[@]}"}"; do pull_and_save "$ref"; done
if [[ "$IMAGES_FROM_CHART" == 1 ]]; then
  chart_images_to "${WORK}/from-chart.txt"
  mapfile -t refs < "${WORK}/from-chart.txt"
  [[ ${#refs[@]} -gt 0 ]] || die "--images-from-chart: the chart rendered no images (is helm installed?)"
  for ref in "${refs[@]}"; do pull_and_save "$ref"; done
fi

# --- 2. chart ------------------------------------------------------------------------------------
if [[ -d "$CHART" ]]; then
  command -v helm >/dev/null || die "helm is needed to package $CHART (or pass a packaged .tgz)"
  helm package "$CHART" -d "${STAGE}/chart" >/dev/null
elif [[ -f "$CHART" && "$CHART" == *.tgz ]]; then
  cp -- "$CHART" "${STAGE}/chart/"
else
  die "chart not found: $CHART"
fi
log "chart $(ls "${STAGE}/chart")"

# --- 3. values -----------------------------------------------------------------------------------
mapfile -t vf < <(values_files)
[[ ${#vf[@]} -gt 0 ]] || die "no values-*.yaml in $VALUES_DIR"
for f in "${vf[@]}"; do cp -- "$f" "${STAGE}/values/"; done
log "values $(cd "${STAGE}/values" && ls | tr '\n' ' ')"

# --- 4. pinned deps ------------------------------------------------------------------------------
if [[ "$FETCH_DEPS" == 1 ]]; then
  command -v curl >/dev/null || die "curl is needed for --fetch-deps"
  DEPS_DIR="${WORK}/cache"
fi
while IFS=$'\t' read -r a sha dest url; do
  [[ "$a" == noarch || "$a" == "$ARCH" ]] || continue
  if [[ "$NO_K3S" == 1 && "$dest" == k3s/* ]]; then continue; fi
  src="${DEPS_DIR}/${dest}"
  if [[ "$FETCH_DEPS" == 1 && ! -f "$src" ]]; then
    mkdir -p "$(dirname "$src")"
    log "download ${dest}"
    curl --fail --location --silent --show-error --retry 3 -o "$src" "$url"
  fi
  [[ -f "$src" ]] || die "missing dep ${dest} in ${DEPS_DIR} (run fetch-deps.ps1)"
  got="$(sha256sum "$src" | awk '{print $1}')"
  [[ "$got" == "$sha" ]] || die "SHA-256 mismatch for ${dest}: expected ${sha}, got ${got}"
  mkdir -p "${STAGE}/deps/$(dirname "$dest")"
  cp -- "$src" "${STAGE}/deps/${dest}"
  log "dep ok ${dest}"
done < <(lock_rows)
cp -- "$LOCK_FILE" "${STAGE}/deps/deps.lock"

# --- 5. microk8s (LAN) ---------------------------------------------------------------------------
if [[ "$WITH_MICROK8S" == 1 ]]; then
  command -v snap >/dev/null || die "--with-microk8s needs snapd on this host"
  host_arch="$(dpkg --print-architecture 2>/dev/null || uname -m)"
  [[ "$host_arch" == "$ARCH" || ( "$host_arch" == x86_64 && "$ARCH" == amd64 ) || ( "$host_arch" == aarch64 && "$ARCH" == arm64 ) ]] \
    || die "snap download fetches the host arch ($host_arch) only; run on an $ARCH host"
  mk="${STAGE}/deps/microk8s"
  mkdir -p "$mk"
  # microk8s 1.30 is built on core20 (snapcraft store, 28 Dec 2026). snapd snap keeps old snapd rpms happy.
  snap download microk8s --channel="$MICROK8S_CHANNEL" --target-directory="$mk" >/dev/null
  snap download core20 --target-directory="$mk" >/dev/null
  snap download snapd --target-directory="$mk" >/dev/null
  log "microk8s snaps: $(cd "$mk" && ls | tr '\n' ' ')"
  if [[ "$WITH_MICROK8S_IMAGES" == 1 ]]; then
    [[ "${CI:-}" == "true" ]] || die "--with-microk8s-images installs microk8s on this host; only allowed when CI=true"
    log "installing microk8s on this CI runner to export its add-on images"
    sudo snap install microk8s --classic --channel="$MICROK8S_CHANNEL"
    sudo microk8s status --wait-ready --timeout 600
    sudo microk8s enable dns
    sudo microk8s enable hostpath-storage
    sudo microk8s enable ingress
    sudo microk8s kubectl wait --for=condition=Ready pods --all -A --timeout=600s
    sudo microk8s images export-local > "${mk}/microk8s-images.tar"
    log "microk8s images exported ($(du -h "${mk}/microk8s-images.tar" | cut -f1))"
  fi
fi

# --- 6. scripts + runbooks -----------------------------------------------------------------------
for s in "${REPO_ROOT}"/deploy/bootstrap/*.sh; do
  # Strip CR in case a Windows checkout turned the scripts into CRLF.
  tr -d '\r' < "$s" > "${STAGE}/bootstrap/$(basename "$s")"
  chmod 0755 "${STAGE}/bootstrap/$(basename "$s")"
done
if [[ -d "${REPO_ROOT}/docs/runbooks" ]]; then cp -- "${REPO_ROOT}"/docs/runbooks/*.md "${STAGE}/runbooks/" 2>/dev/null || true; fi

# --- 7. image coverage check ---------------------------------------------------------------------
list_have() {
  local t
  : > "${WORK}/have.txt"
  shopt -s nullglob
  for t in "${STAGE}"/images/*.tar; do tar_image_refs "$t" | while IFS= read -r r; do norm_ref "$r"; done >> "${WORK}/have.txt"; done
  shopt -u nullglob
}
list_have
chart_images_to "${WORK}/want.txt"
mapfile -t want < "${WORK}/want.txt"
log "chart images: $(tr '\n' ' ' < "${WORK}/want.txt")"
missing=0
for r in "${want[@]+"${want[@]}"}"; do
  [[ -n "$r" ]] || continue
  if grep -qxF "$(norm_ref "$r")" "${WORK}/have.txt"; then continue; fi
  if [[ "$PULL_MISSING" == 1 ]] && command -v docker >/dev/null; then
    warn "chart uses ${r} but no image tar carries it; pulling it"
    pull_and_save "$r"
  else
    warn "chart uses ${r} but no image tar carries it"
    missing=1
  fi
done
if [[ "$missing" == 1 && "$STRICT" == 1 ]]; then die "images missing (see warnings)"; fi
shopt -s nullglob
img_tars=("${STAGE}"/images/*.tar)
shopt -u nullglob
[[ ${#img_tars[@]} -gt 0 ]] || die "bundle has no images; pass --images-dir, --image or --images-from-chart"
# A wrong-arch image only fails on the box ("exec format error"), so catch it here.
for t in "${img_tars[@]}"; do
  archs="$(tar_image_archs "$t" | sort -u | tr '\n' ' ')"
  if [[ -z "$archs" ]]; then warn "$(basename "$t"): could not read the image architecture"; continue; fi
  [[ "$archs" == "${ARCH} " ]] || die "$(basename "$t") is for '${archs% }', the bundle is ${ARCH}"
  log "image $(basename "$t"): ${ARCH}"
done
# --- 8. VERSION + SHA256SUMS + tar ---------------------------------------------------------------
git_sha="$(git -C "$REPO_ROOT" rev-parse --short=12 HEAD 2>/dev/null || echo unknown)"
k3s_ver="$(grep -o -m1 -E 'k3s/releases/download/v[^/]+' "$LOCK_FILE" | sed -n '1{s#.*/##; s#%2B#+#; p}' || true)"
helm_ver="$(grep -o -m1 -E 'helm-v[0-9.]+' "$LOCK_FILE" | sed -n '1{s/^helm-//; p}' || true)"
cat > "${STAGE}/VERSION" <<EOF
version=${VERSION}
arch=${ARCH}
variant=${VARIANT:-default}
git_sha=${git_sha}
k3s=$([[ "$NO_K3S" == 1 ]] && echo none || echo "$k3s_ver")
helm=${helm_ver}
microk8s=$([[ "$WITH_MICROK8S" == 1 ]] && echo "$MICROK8S_CHANNEL" || echo none)
created_utc=$(date -u +%Y-%m-%dT%H:%M:%SZ)
EOF

( cd "$STAGE" && find . -type f ! -name SHA256SUMS -printf '%P\0' | sort -z | xargs -0 sha256sum ) > "${WORK}/SHA256SUMS"
mv "${WORK}/SHA256SUMS" "${STAGE}/SHA256SUMS"

tar --owner=0 --group=0 --numeric-owner -C "$OUT_DIR" -czf "${OUT_DIR}/${NAME}.tar.gz" "$NAME"
( cd "$OUT_DIR" && sha256sum "${NAME}.tar.gz" > "${NAME}.tar.gz.sha256" )
rm -rf -- "$STAGE"

log "done: ${OUT_DIR}/${NAME}.tar.gz ($(du -h "${OUT_DIR}/${NAME}.tar.gz" | cut -f1))"
log "      ${OUT_DIR}/${NAME}.tar.gz.sha256"
