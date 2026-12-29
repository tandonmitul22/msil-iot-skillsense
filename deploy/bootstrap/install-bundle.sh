#!/usr/bin/env bash
# install-bundle.sh - install or upgrade Skillsense from an offline bundle. No registry, no internet.
# Works on k3s (dev EC2) and MicroK8s (plant LAN). Safe to run again.
#
#   sudo bash install-bundle.sh --bundle /opt/skillsense/bundles/skillsense-bundle-0.1.0-arm64.tar.gz --values ec2
#   sudo bash install-bundle.sh --bundle /opt/skillsense/releases/skillsense-bundle-0.1.0-amd64 --values lan
#
# Steps:
#   1. extract the .tar.gz to /opt/skillsense/releases/<name>/ (checks <bundle>.sha256 first if present)
#   2. sha256sum -c SHA256SUMS inside the bundle; checks the bundle arch matches this host
#   3. installs the bundled helm to /usr/local/bin/helm when missing or different
#   4. imports each images/*.tar into containerd (k3s ctr / microk8s images import), skips ones already there
#   5. creates the namespace
#   6. secrets (the chart only references them by name, see deploy/helm/skillsense/values.yaml):
#      - /etc/skillsense/secrets.env (root, 0600) is created with random values (openssl) if absent:
#          DB_PASSWORD=...   -> Secret skillsense-db, key "password"
#          every other KEY   -> Secret skillsense-app, one env var each (JWT_SECRET, ...)
#      - each Secret is created only if it does not exist; existing ones are never changed
#      - skillsense-tls: when the Secret is absent, a self-signed cert is made (CN --tls-host, SANs
#        for localhost, this host's name and IPv4 addresses) and its public part is written to
#        /etc/skillsense/tls/skillsense-selfsigned.crt for browsers to trust. On the LAN, create
#        the Secret from the plant CA cert first, or pass --no-self-signed-tls
#   7. refuses to install while the rendered chart still contains a "change-me" placeholder
#   8. on upgrade: runs the chart's backup CronJob once as a Job and waits (skip: --no-pre-backup)
#   9. helm upgrade --install with values/values-<name>.yaml (+ /etc/skillsense/values-local.yaml if present)
#      --wait; --atomic when a deployed release already exists (a failed upgrade rolls back by itself)
#  10. prints pods, services, ingress, PVCs and helm history
#  11. unpins app images of older releases (kubelet may then reclaim them under disk pressure;
#      the previous release's images stay pinned for a rollback) and removes extracted bundle
#      folders older than the previous one
#
# Options:
#   --bundle PATH        .tar.gz or extracted folder (default: the folder above this script)
#   --values NAME|FILE   ec2 | lan | path to a values file (default: ec2 on k3s, lan on MicroK8s)
#   --runtime R          auto | k3s | microk8s (default auto)
#   --namespace NS       default skillsense
#   --release NAME       default skillsense
#   --secrets-file FILE  default /etc/skillsense/secrets.env
#   --tls-host NAME      CN/SAN of a generated self-signed cert (default skillsense-dev)
#   --no-self-signed-tls never generate skillsense-tls; warn when it is missing
#   --no-prune           keep every extracted bundle folder and every release's images pinned
#   --timeout DUR        helm --timeout (default 15m; the 1.5 GB EC2 is slow to start Postgres)
#   --skip-images        do not import images
#   --no-pre-backup      do not run the backup Job before an upgrade
#   --dry-run            render and validate against the cluster, change nothing in the release
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BUNDLE=""
VALUES=""
RUNTIME=auto
NAMESPACE=skillsense
RELEASE=skillsense
SECRETS_FILE=/etc/skillsense/secrets.env
TLS_HOST=skillsense-dev
SELF_SIGNED_TLS=1
PRUNE=1
TIMEOUT=15m
# Secret names and key: must match deploy/helm/skillsense/values.yaml
# (database.existingSecret / database.passwordKey, app.existingSecret, ingress.tls.secretName).
DB_SECRET=skillsense-db
DB_SECRET_KEY=password
APP_SECRET=skillsense-app
TLS_SECRET=skillsense-tls
SKIP_IMAGES=0
PRE_BACKUP=1
DRY_RUN=0

RELEASES_DIR=/opt/skillsense/releases
STATE_DIR=/var/lib/skillsense
LOCAL_VALUES=/etc/skillsense/values-local.yaml
HELM=/usr/local/bin/helm

log()  { printf '[%s] %s\n' "$(date +%H:%M:%S)" "$*"; }
warn() { printf '[%s] WARN: %s\n' "$(date +%H:%M:%S)" "$*" >&2; }
die()  { printf '[%s] ERROR: %s\n' "$(date +%H:%M:%S)" "$*" >&2; exit 1; }
usage() { awk 'NR>1 && /^set -euo/ {exit} NR>1' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 2; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --bundle) BUNDLE="${2:?}"; shift 2 ;;
    --values) VALUES="${2:?}"; shift 2 ;;
    --runtime) RUNTIME="${2:?}"; shift 2 ;;
    --namespace) NAMESPACE="${2:?}"; shift 2 ;;
    --release) RELEASE="${2:?}"; shift 2 ;;
    --secrets-file) SECRETS_FILE="${2:?}"; shift 2 ;;
    --tls-host) TLS_HOST="${2:?}"; shift 2 ;;
    --no-self-signed-tls) SELF_SIGNED_TLS=0; shift ;;
    --no-prune) PRUNE=0; shift ;;
    --timeout) TIMEOUT="${2:?}"; shift 2 ;;
    --skip-images) SKIP_IMAGES=1; shift ;;
    --no-pre-backup) PRE_BACKUP=0; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    -h|--help) usage ;;
    *) warn "unknown argument: $1"; usage ;;
  esac
done

[[ "$(id -u)" -eq 0 ]] || die "run as root (sudo bash $0 ...)"
dns_label='^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$'
[[ "$NAMESPACE" =~ $dns_label ]] || die "bad namespace: $NAMESPACE"
[[ "$RELEASE" =~ $dns_label ]] || die "bad release name: $RELEASE"
[[ "$TIMEOUT" =~ ^[0-9]+[smh]$ ]] || die "bad --timeout: $TIMEOUT"
[[ "$TLS_HOST" =~ ^[A-Za-z0-9.-]+$ ]] || die "bad --tls-host: $TLS_HOST"

mkdir -p /var/log/skillsense "$STATE_DIR"
LOG_FILE="/var/log/skillsense/install-bundle-$(date +%Y%m%d-%H%M%S).log"
exec > >(tee -a "$LOG_FILE") 2>&1
log "log: $LOG_FILE"

case "$(uname -m)" in
  aarch64|arm64) HOST_ARCH=arm64 ;;
  x86_64|amd64) HOST_ARCH=amd64 ;;
  *) die "unsupported CPU: $(uname -m)" ;;
esac

# --- runtime -------------------------------------------------------------------------------------
if [[ "$RUNTIME" == auto ]]; then
  if [[ -x /usr/local/bin/k3s ]] && systemctl is-active --quiet k3s; then RUNTIME=k3s
  elif command -v microk8s >/dev/null 2>&1; then RUNTIME=microk8s
  else die "no running k3s or microk8s found; run install-k3s-airgap.sh or install-microk8s-offline.sh first"
  fi
fi
case "$RUNTIME" in
  k3s)
    export KUBECONFIG=/etc/rancher/k3s/k3s.yaml
    KC=(/usr/local/bin/k3s kubectl)
    CTR=(/usr/local/bin/k3s ctr -n k8s.io)
    import_tar() { "${CTR[@]}" images import "$1"; }
    ;;
  microk8s)
    MK="$(command -v microk8s)"
    install -d -m 0700 /etc/skillsense
    ( umask 077; "$MK" config > /etc/skillsense/microk8s.kubeconfig )
    export KUBECONFIG=/etc/skillsense/microk8s.kubeconfig
    KC=("$MK" kubectl)
    CTR=("$MK" ctr -n k8s.io)
    # "microk8s images import" pushes the image to every node of a multi-node cluster.
    import_tar() { "$MK" images import < "$1"; }
    ;;
  *) die "--runtime must be auto, k3s or microk8s" ;;
esac
[[ -n "$VALUES" ]] || { [[ "$RUNTIME" == k3s ]] && VALUES=ec2 || VALUES=lan; }
log "runtime: ${RUNTIME}, values: ${VALUES}"

# --- 1. locate / extract the bundle -------------------------------------------------------------
if [[ -z "$BUNDLE" ]]; then BUNDLE="$(cd "${SCRIPT_DIR}/.." && pwd)"; fi
if [[ -f "$BUNDLE" ]]; then
  [[ "$BUNDLE" == *.tar.gz ]] || die "bundle file must be .tar.gz: $BUNDLE"
  name="$(basename "$BUNDLE" .tar.gz)"
  [[ "$name" =~ ^skillsense-bundle-[0-9A-Za-z][0-9A-Za-z._+-]*-(arm64|amd64)$ ]] || die "unexpected bundle name: $name"
  if [[ -f "${BUNDLE}.sha256" ]]; then
    ( cd "$(dirname "$BUNDLE")" && sha256sum --quiet -c "$(basename "$BUNDLE").sha256" ) || die "outer checksum failed: ${BUNDLE}"
    log "outer checksum ok"
  else
    warn "no ${BUNDLE}.sha256 next to the bundle; relying on SHA256SUMS inside"
  fi
  # head closes the pipe early; that SIGPIPE is expected, so ignore the pipeline status.
  top="$(tar -tzf "$BUNDLE" 2>/dev/null | head -n1 | cut -d/ -f1 || true)"
  [[ "$top" == "$name" ]] || die "bundle top folder is '${top}', expected '${name}'"
  dest="${RELEASES_DIR}/${name}"
  if [[ -f "${dest}/SHA256SUMS" ]] && ( cd "$dest" && sha256sum --quiet -c SHA256SUMS >/dev/null 2>&1 ); then
    log "already extracted: ${dest}"
  else
    rm -rf -- "${dest}.partial"
    mkdir -p "${dest}.partial"
    tar --no-same-owner --no-same-permissions -xzf "$BUNDLE" -C "${dest}.partial"
    rm -rf -- "$dest"
    mv "${dest}.partial/${name}" "$dest"
    rmdir "${dest}.partial"
    log "extracted to ${dest}"
  fi
  B="$dest"
elif [[ -d "$BUNDLE" ]]; then
  B="$(cd "$BUNDLE" && pwd)"
else
  die "bundle not found: $BUNDLE"
fi

# --- 2. verify ----------------------------------------------------------------------------------
[[ -f "${B}/SHA256SUMS" && -f "${B}/VERSION" ]] || die "${B} is not a Skillsense bundle (no SHA256SUMS/VERSION)"
( cd "$B" && sha256sum --quiet -c SHA256SUMS ) || die "checksum failed inside ${B}"
BUNDLE_VERSION="$(sed -n 's/^version=//p' "${B}/VERSION")"
BUNDLE_ARCH="$(sed -n 's/^arch=//p' "${B}/VERSION")"
[[ "$BUNDLE_ARCH" == "$HOST_ARCH" ]] || die "bundle is ${BUNDLE_ARCH}, this host is ${HOST_ARCH}"
log "bundle ${BUNDLE_VERSION} (${BUNDLE_ARCH}) verified: ${B}"

shopt -s nullglob
charts=("${B}"/chart/*.tgz)
image_tars=("${B}"/images/*.tar)
shopt -u nullglob
[[ ${#charts[@]} -eq 1 ]] || die "expected exactly one chart .tgz in ${B}/chart"
CHART="${charts[0]}"

case "$VALUES" in
  ec2|lan) VALUES_FILE="${B}/values/values-${VALUES}.yaml" ;;
  *) VALUES_FILE="$VALUES" ;;
esac
[[ -f "$VALUES_FILE" ]] || die "values file not found: ${VALUES_FILE}"
declare -a VALUES_ARGS=(-f "$VALUES_FILE")
if [[ -f "$LOCAL_VALUES" ]]; then
  VALUES_ARGS+=(-f "$LOCAL_VALUES")
  log "site overrides: ${LOCAL_VALUES}"
fi

# --- 3. helm ------------------------------------------------------------------------------------
shopt -s nullglob
helm_tgz=("${B}"/deps/helm/"${HOST_ARCH}"/helm-*-linux-"${HOST_ARCH}".tar.gz)
shopt -u nullglob
if [[ ${#helm_tgz[@]} -gt 0 ]]; then
  tmpd="$(mktemp -d)"
  tar -xzf "${helm_tgz[0]}" -C "$tmpd" "linux-${HOST_ARCH}/helm"
  if [[ ! -x "$HELM" ]] || ! cmp -s "${tmpd}/linux-${HOST_ARCH}/helm" "$HELM"; then
    install -m 0755 "${tmpd}/linux-${HOST_ARCH}/helm" "$HELM"
    log "helm installed: $("$HELM" version --short)"
  fi
  rm -rf -- "$tmpd"
fi
[[ -x "$HELM" ]] || die "helm not found at ${HELM} and not in the bundle"

"${KC[@]}" get --raw /readyz >/dev/null || die "cluster API is not ready"

# --- 4. images ----------------------------------------------------------------------------------
# Disk: on the 30 GB EC2 the OS, swap, containerd, bundles and the local-path PVCs share one
# filesystem, and kubelet evicts pods below 10 % free (see docs/build/reports/W2-7.md).
for d in /var/lib/rancher /var/snap/microk8s /var/lib; do
  [[ -d "$d" ]] || continue
  free_mb="$(df -Pm "$d" | awk 'NR==2 {print $4}')"
  if (( free_mb < 2048 )); then die "only ${free_mb} MiB free on $(df -P "$d" | awk 'NR==2 {print $6}'); free space before installing"; fi
  if (( free_mb < 5120 )); then warn "only ${free_mb} MiB free on $(df -P "$d" | awk 'NR==2 {print $6}')"; fi
  break
done
declare -a CURRENT_MARKERS=()
if [[ "$SKIP_IMAGES" == 0 ]]; then
  [[ ${#image_tars[@]} -gt 0 ]] || die "no images in ${B}/images"
  mkdir -p "${STATE_DIR}/imported"
  present="$("${CTR[@]}" images ls -q 2>/dev/null || true)"
  for t in "${image_tars[@]}"; do
    rel="images/$(basename "$t")"
    sha="$(awk -v f="$rel" '$2==f {print $1}' "${B}/SHA256SUMS")"
    marker="${STATE_DIR}/imported/${sha}.refs"
    CURRENT_MARKERS+=("$marker")
    if [[ -s "$marker" ]]; then
      all=1
      while IFS= read -r ref; do grep -qxF "$ref" <<<"$present" || { all=0; break; }; done < "$marker"
      if [[ "$all" == 1 ]]; then log "image already present: $(basename "$t")"; continue; fi
    fi
    log "importing $(basename "$t") ($(du -h "$t" | cut -f1))"
    out="$(import_tar "$t" 2>&1)" || { printf '%s\n' "$out" >&2; die "import failed: $t"; }
    printf '%s\n' "$out"
    # ctr prints "unpacking <ref> (sha256:...)...done" per image.
    sed -n -E 's/^unpacking ([^ ]+) \(sha256:.*/\1/p' <<<"$out" > "${marker}.new"
    mv -f "${marker}.new" "$marker"
    # Pinned images are never removed by kubelet image garbage collection.
    while IFS= read -r ref; do
      [[ -n "$ref" ]] && "${CTR[@]}" images label "$ref" io.cri-containerd.pinned=pinned >/dev/null 2>&1 || true
    done < "$marker"
  done
fi

# --- 5. namespace -------------------------------------------------------------------------------
"${KC[@]}" create namespace "$NAMESPACE" --dry-run=client -o yaml | "${KC[@]}" apply -f - >/dev/null
"${KC[@]}" label namespace "$NAMESPACE" app.kubernetes.io/part-of=skillsense \
  pod-security.kubernetes.io/warn=restricted --overwrite >/dev/null
log "namespace ${NAMESPACE} ready"

# --- 6. secrets ---------------------------------------------------------------------------------
install -d -m 0700 -o root -g root "$(dirname "$SECRETS_FILE")"
if [[ ! -f "$SECRETS_FILE" ]]; then
  command -v openssl >/dev/null || die "openssl is needed to generate secrets"
  ( umask 077
    cat > "${SECRETS_FILE}.new" <<EOF
# Skillsense secrets. Created $(date -u +%Y-%m-%dT%H:%M:%SZ) by install-bundle.sh. Root only (0600).
# DB_PASSWORD  -> Secret ${DB_SECRET} (key "${DB_SECRET_KEY}"). Hex only: it goes into DATABASE_URL.
# other keys   -> Secret ${APP_SECRET}, one backend env var each.
# The Secrets are made from this file ONCE. To rotate: docs/runbooks/upgrade.md "Rotate secrets".
DB_PASSWORD=$(openssl rand -hex 24)
JWT_SECRET=$(openssl rand -hex 32)
EOF
  )
  mv -f "${SECRETS_FILE}.new" "$SECRETS_FILE"
  log "generated ${SECRETS_FILE} (random values; keep a copy in the team password vault)"
fi
# Fix owner/mode if someone edited the file with a different umask.
if [[ "$(stat -c '%u:%a' "$SECRETS_FILE")" != "0:600" ]]; then
  warn "${SECRETS_FILE} was not root 0600; fixing"
  chown root:root "$SECRETS_FILE"; chmod 0600 "$SECRETS_FILE"
fi
env_value() { sed -n "s/^$1=//p" "$SECRETS_FILE" | tail -n1; }
for k in DB_PASSWORD JWT_SECRET; do
  v="$(env_value "$k")"
  [[ -n "$v" ]] || die "${SECRETS_FILE} has no value for ${k}"
  [[ "$v" != *CHANGE_ME* ]] || die "${SECRETS_FILE}: ${k} is still CHANGE_ME"
done
[[ "$(env_value DB_PASSWORD)" =~ ^[A-Za-z0-9._~-]+$ ]] || die "DB_PASSWORD must be URL-safe (letters, digits, . _ ~ -): it is put into DATABASE_URL"

SECRET_TMP="$(mktemp -d /run/skillsense-secrets.XXXXXX)"
trap 'rm -rf -- "$SECRET_TMP"' EXIT
secret_exists() { "${KC[@]}" -n "$NAMESPACE" get secret "$1" >/dev/null 2>&1; }
label_secret() { "${KC[@]}" -n "$NAMESPACE" label secret "$1" app.kubernetes.io/part-of=skillsense --overwrite >/dev/null; }

if secret_exists "$DB_SECRET"; then
  log "secret ${DB_SECRET} exists; left unchanged"
elif [[ "$DRY_RUN" == 1 ]]; then
  log "dry run: would create secret ${DB_SECRET}"
else
  # Values go through files, never the command line (visible in ps).
  printf '%s' "$(env_value DB_PASSWORD)" > "${SECRET_TMP}/db"
  "${KC[@]}" -n "$NAMESPACE" create secret generic "$DB_SECRET" --from-file="${DB_SECRET_KEY}=${SECRET_TMP}/db" >/dev/null
  label_secret "$DB_SECRET"
  log "created secret ${DB_SECRET} from ${SECRETS_FILE}"
fi

if secret_exists "$APP_SECRET"; then
  log "secret ${APP_SECRET} exists; left unchanged"
elif [[ "$DRY_RUN" == 1 ]]; then
  log "dry run: would create secret ${APP_SECRET}"
else
  grep -E '^[A-Za-z_][A-Za-z0-9_]*=' "$SECRETS_FILE" | grep -v '^DB_PASSWORD=' > "${SECRET_TMP}/app.env"
  "${KC[@]}" -n "$NAMESPACE" create secret generic "$APP_SECRET" --from-env-file="${SECRET_TMP}/app.env" >/dev/null
  label_secret "$APP_SECRET"
  log "created secret ${APP_SECRET} ($(cut -d= -f1 "${SECRET_TMP}/app.env" | paste -sd, -))"
fi

if secret_exists "$TLS_SECRET"; then
  log "secret ${TLS_SECRET} exists; left unchanged"
elif [[ "$DRY_RUN" == 1 ]]; then
  log "dry run: would create a self-signed secret ${TLS_SECRET}"
elif [[ "$SELF_SIGNED_TLS" == 0 ]]; then
  warn "secret ${TLS_SECRET} is missing; create it from the plant CA cert (docs/runbooks/move-to-lan.md)"
else
  command -v openssl >/dev/null || die "openssl is needed for the self-signed certificate"
  # SANs: the --tls-host name, localhost (SSH port-forward), this host's names and IPv4
  # addresses (pod and service ranges 10.42/10.43 left out).
  san="DNS:${TLS_HOST},DNS:localhost,IP:127.0.0.1"
  for n in "$(hostname -s 2>/dev/null || true)" "$(hostname -f 2>/dev/null || true)"; do
    if [[ -n "$n" && "$n" != "$TLS_HOST" && "$n" =~ ^[A-Za-z0-9.-]+$ && ",${san}," != *",DNS:${n},"* ]]; then san+=",DNS:${n}"; fi
  done
  for ip in $(hostname -I 2>/dev/null || true); do
    if [[ "$ip" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ && "$ip" != 10.42.* && "$ip" != 10.43.* ]]; then san+=",IP:${ip}"; fi
  done
  openssl req -x509 -newkey rsa:2048 -nodes -days 825 -sha256 -subj "/CN=${TLS_HOST}" \
    -addext "subjectAltName=${san}" -addext "extendedKeyUsage=serverAuth" \
    -keyout "${SECRET_TMP}/tls.key" -out "${SECRET_TMP}/tls.crt" 2>"${SECRET_TMP}/openssl.err" \
    || { cat "${SECRET_TMP}/openssl.err" >&2; die "openssl could not make the self-signed certificate"; }
  "${KC[@]}" -n "$NAMESPACE" create secret tls "$TLS_SECRET" --cert="${SECRET_TMP}/tls.crt" --key="${SECRET_TMP}/tls.key" >/dev/null
  label_secret "$TLS_SECRET"
  # The public certificate only (never the key), so a PC can be told to trust it.
  install -d -m 0755 /etc/skillsense/tls
  install -m 0644 "${SECRET_TMP}/tls.crt" /etc/skillsense/tls/skillsense-selfsigned.crt
  log "created self-signed ${TLS_SECRET}: ${san}"
  log "  public cert: /etc/skillsense/tls/skillsense-selfsigned.crt (browsers warn until it is trusted)"
  [[ "$VALUES" == ec2 ]] || warn "self-signed ${TLS_SECRET} on '${VALUES}': replace it with the plant CA cert (docs/runbooks/move-to-lan.md)"
fi
rm -rf -- "${SECRET_TMP:?}"/*

# --- 7. placeholders ----------------------------------------------------------------------------
if "$HELM" template "$RELEASE" "$CHART" -n "$NAMESPACE" "${VALUES_ARGS[@]}" > "${STATE_DIR}/rendered-${RELEASE}.yaml"; then
  if grep -qiE 'change[-_]me' "${STATE_DIR}/rendered-${RELEASE}.yaml"; then
    grep -niE 'change[-_]me' "${STATE_DIR}/rendered-${RELEASE}.yaml" | head -n 10 >&2
    die "the rendered chart still has change-me placeholders; set real values in ${LOCAL_VALUES}"
  fi
else
  die "helm template failed with ${VALUES_FILE}"
fi
# --- 8. release state + pre-upgrade backup ------------------------------------------------------
status="$("$HELM" status "$RELEASE" -n "$NAMESPACE" -o json 2>/dev/null | grep -o '"status":"[a-z-]*"' | head -n1 | cut -d'"' -f4 || true)"
log "current release status: ${status:-not installed}"
declare -a HELM_EXTRA=()
case "${status:-}" in
  "") ;;
  deployed|superseded) HELM_EXTRA+=(--atomic) ;;
  failed) warn "last release failed; upgrading without --atomic so the fix can land" ;;
  pending-*) die "release is ${status} (an earlier helm run was cut off). See docs/runbooks/rollback.md, 'Stuck pending release'." ;;
  *) warn "unexpected release status '${status}'" ;;
esac

if [[ "$PRE_BACKUP" == 1 && "$DRY_RUN" == 0 && "${status:-}" == deployed ]]; then
  cj="$("${KC[@]}" -n "$NAMESPACE" get cronjob -l app.kubernetes.io/instance="$RELEASE" -o name 2>/dev/null | grep -m1 backup || true)"
  if [[ -n "$cj" ]]; then
    cj="cronjob/${cj##*/}"
    job="pre-upgrade-$(date +%Y%m%d%H%M%S)"
    log "pre-upgrade backup: ${cj} -> job/${job}"
    "${KC[@]}" -n "$NAMESPACE" create job "$job" --from="$cj" >/dev/null
    "${KC[@]}" -n "$NAMESPACE" wait --for=condition=complete "job/${job}" --timeout=900s \
      || die "pre-upgrade backup job/${job} did not complete; not upgrading (use --no-pre-backup to override)"
  else
    warn "no backup CronJob found for release ${RELEASE}; take a manual dump (docs/runbooks/backup-restore.md)"
  fi
fi

# --- 9. helm upgrade --install ------------------------------------------------------------------
on_fail() {
  warn "helm failed. Recent events and pods:"
  "${KC[@]}" -n "$NAMESPACE" get pods -o wide || true
  "${KC[@]}" -n "$NAMESPACE" get events --sort-by=.lastTimestamp | tail -n 30 || true
  free -m || true
}
declare -a HELM_ARGS=(upgrade --install "$RELEASE" "$CHART" -n "$NAMESPACE" "${VALUES_ARGS[@]}"
  --wait --timeout "$TIMEOUT" --history-max 10 "${HELM_EXTRA[@]+"${HELM_EXTRA[@]}"}")
if [[ "$DRY_RUN" == 1 ]]; then
  "$HELM" "${HELM_ARGS[@]}" --dry-run=server > "${STATE_DIR}/dry-run-${RELEASE}.yaml" || { on_fail; die "dry run failed"; }
  log "dry run ok; rendered manifests: ${STATE_DIR}/dry-run-${RELEASE}.yaml"
  exit 0
fi
log "helm ${HELM_ARGS[*]}"
"$HELM" "${HELM_ARGS[@]}" || { on_fail; die "helm upgrade --install failed"; }

# --- 10. status ----------------------------------------------------------------------------------
printf '%s\n' "${BUNDLE_VERSION}" > "${STATE_DIR}/installed-version"
"${KC[@]}" -n "$NAMESPACE" get pods,svc,ingress,pvc -o wide
"$HELM" history "$RELEASE" -n "$NAMESPACE" --max 5
free -m
df -h / /var/lib 2>/dev/null | awk '!seen[$0]++' || true

# --- 11. prune --------------------------------------------------------------------------------
# install-bundle pins every image it imports, so kubelet image GC never removes them. Keep the
# pin on this release's and the previous release's images (rollback) and drop it from older
# skillsense/* images, so GC may reclaim them when the disk passes image-gc-high-threshold.
if [[ "$PRUNE" == 1 && "$SKIP_IMAGES" == 0 && ${#CURRENT_MARKERS[@]} -gt 0 ]]; then
  mkdir -p "${STATE_DIR}/release-refs"
  rr="${STATE_DIR}/release-refs"
  cat -- "${CURRENT_MARKERS[@]}" | sed '/^$/d' | sort -u > "${rr}/current.new"
  if [[ -f "${rr}/current" ]] && ! cmp -s "${rr}/current.new" "${rr}/current"; then mv -f "${rr}/current" "${rr}/previous"; fi
  mv -f "${rr}/current.new" "${rr}/current"
  # No "previous" file on the first install: cat fails, and pipefail + set -e would end the script.
  keep="$(cat "${rr}/current" "${rr}/previous" 2>/dev/null | sort -u || true)"
  # No refs read from the import output (unknown runtime output format): unpin nothing.
  [[ -s "${rr}/current" ]] || { warn "no image refs recorded for this bundle; old images left pinned"; keep=""; }
  if [[ -n "$keep" ]]; then
    while IFS= read -r ref; do
      [[ -n "$ref" ]] || continue
      if grep -qxF "$ref" <<<"$keep"; then continue; fi
      if "${CTR[@]}" images label "$ref" io.cri-containerd.pinned= >/dev/null 2>&1; then log "unpinned old image ${ref}"; fi
    done < <("${CTR[@]}" images ls -q 2>/dev/null | grep -E '^(docker\.io/)?skillsense/' || true)
  fi
fi
# Extracted bundle folders: keep this one and the newest other one; the .tar.gz files stay.
if [[ "$PRUNE" == 1 && -d "$RELEASES_DIR" ]]; then
  while IFS= read -r old; do
    [[ "$(basename "$old")" == skillsense-bundle-* && "$old" != "$B" ]] || continue
    rm -rf -- "$old"
    log "removed old extracted bundle ${old}"
  done < <(find "$RELEASES_DIR" -mindepth 1 -maxdepth 1 -type d -name 'skillsense-bundle-*' ! -path "$B" -printf '%T@ %p\n' \
             | sort -rn | awk 'NR > 1 {print $2}')
fi
log "Skillsense ${BUNDLE_VERSION} installed in namespace ${NAMESPACE}. Log: ${LOG_FILE}"
