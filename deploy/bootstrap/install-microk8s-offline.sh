#!/usr/bin/env bash
# install-microk8s-offline.sh - plant LAN variant: MicroK8s 1.30 from local snap files (no internet),
# add-ons dns + hostpath-storage + ingress, then the same install-bundle.sh as the EC2.
# Target: RHEL 8, x86_64, snapd already installed by plant IT (EPEL is not reachable offline).
# Safe to run again.
#
#   sudo bash /opt/skillsense/releases/skillsense-bundle-<v>-amd64/bootstrap/install-microk8s-offline.sh \
#        --dns-servers 10.1.2.3,10.1.2.4
#
# The bundle must be built with make-bundle.sh --with-microk8s-images (CI), so that
# deps/microk8s/ holds microk8s_*.snap/.assert, core20_*.snap/.assert, snapd_*.snap/.assert and
# microk8s-images.tar (the add-on images: Calico, CoreDNS, ingress-nginx, hostpath provisioner).
#
# Options:
#   --bundle-dir DIR      bundle root (default: the folder above this script)
#   --dns-servers LIST    plant DNS servers for CoreDNS, comma separated (default: nameservers in /etc/resolv.conf)
#   --no-ingress          do not enable the nginx ingress add-on (when the plant has its own)
#   --cluster-only        set up MicroK8s only; do not run install-bundle.sh
#   any other argument    passed to install-bundle.sh (for example --values /etc/skillsense/values-plant.yaml)
#
# Multi-node (3 nodes): run this script with --cluster-only on every node, join nodes 2 and 3
# ("microk8s add-node" on node 1, see docs/runbooks/move-to-lan.md), then run it once more on
# node 1 without --cluster-only. "microk8s images import" then copies images to all nodes.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BUNDLE_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
DNS_SERVERS=""
INGRESS=1
CLUSTER_ONLY=0
declare -a PASS=()
WAIT_SECS="${WAIT_SECS:-900}"

log()  { printf '[%s] %s\n' "$(date +%H:%M:%S)" "$*"; }
warn() { printf '[%s] WARN: %s\n' "$(date +%H:%M:%S)" "$*" >&2; }
die()  { printf '[%s] ERROR: %s\n' "$(date +%H:%M:%S)" "$*" >&2; exit 1; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --bundle-dir) BUNDLE_DIR="$(cd "${2:?}" && pwd)"; shift 2 ;;
    --dns-servers) DNS_SERVERS="${2:?}"; shift 2 ;;
    --no-ingress) INGRESS=0; shift ;;
    --cluster-only) CLUSTER_ONLY=1; shift ;;
    -h|--help) awk 'NR>1 && /^set -euo/ {exit} NR>1' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 2 ;;
    *) PASS+=("$1"); shift ;;
  esac
done

[[ "$(id -u)" -eq 0 ]] || die "run as root (sudo bash $0)"
mkdir -p /var/log/skillsense
LOG_FILE="/var/log/skillsense/install-microk8s-$(date +%Y%m%d-%H%M%S).log"
exec > >(tee -a "$LOG_FILE") 2>&1
log "log: $LOG_FILE"

# shellcheck disable=SC1091
. /etc/os-release
[[ "${ID:-}" == rhel && "${VERSION_ID%%.*}" == 8 ]] || warn "built for RHEL 8; this host is ${PRETTY_NAME:-unknown}"

MKD="${BUNDLE_DIR}/deps/microk8s"
[[ -d "$MKD" ]] || die "no ${MKD}; build the bundle with make-bundle.sh --with-microk8s-images"
( cd "$BUNDLE_DIR" && sha256sum --quiet -c SHA256SUMS ) || die "bundle checksum failed: ${BUNDLE_DIR}"

pick() { ls "$MKD"/$1 2>/dev/null | sort -V | tail -n1 || true; }
MK_SNAP="$(pick 'microk8s_*.snap')"
CORE_SNAP="$(pick 'core20_*.snap')"
SNAPD_SNAP="$(pick 'snapd_*.snap')"
[[ -n "$MK_SNAP" && -n "$CORE_SNAP" ]] || die "microk8s or core20 snap missing in ${MKD}"

# --- snapd --------------------------------------------------------------------------------------
command -v snap >/dev/null || die "snapd is not installed. Ask plant IT to install the snapd RPM (EPEL 8), then: systemctl enable --now snapd.socket"
systemctl enable --now snapd.socket >/dev/null
[[ -e /snap ]] || ln -s /var/lib/snapd/snap /snap   # classic snaps need /snap on RHEL
for i in $(seq 1 30); do snap version >/dev/null 2>&1 && break; sleep 2; done
# Offline: never try to refresh from the store.
snap set system refresh.retain=2 >/dev/null 2>&1 || true

snap_install() {   # file [extra args]
  local file="$1"; shift
  local assert="${file%.snap}.assert"
  if [[ -f "$assert" ]]; then
    snap ack "$assert"
    snap install "$file" "$@"
  else
    warn "no $(basename "$assert"); installing $(basename "$file") with --dangerous (no signature check)"
    snap install --dangerous "$file" "$@"
  fi
}

rev_of() { basename "$1" .snap | sed -E 's/^[^_]+_//'; }   # microk8s_8566.snap -> 8566

if [[ -n "$SNAPD_SNAP" ]] && ! snap list snapd >/dev/null 2>&1; then
  log "installing snapd snap $(rev_of "$SNAPD_SNAP")"
  snap_install "$SNAPD_SNAP"
fi
if ! snap list core20 >/dev/null 2>&1; then
  log "installing core20 $(rev_of "$CORE_SNAP")"
  snap_install "$CORE_SNAP"
fi
want_rev="$(rev_of "$MK_SNAP")"
have_rev="$(snap list microk8s 2>/dev/null | awk 'NR==2 {print $3}' || true)"
if [[ "$have_rev" == "$want_rev" ]]; then
  log "microk8s revision ${want_rev} already installed"
else
  log "installing microk8s revision ${want_rev} (was: ${have_rev:-none})"
  snap_install "$MK_SNAP" --classic
fi
snap refresh --hold microk8s >/dev/null 2>&1 || true

MK=/snap/bin/microk8s
"$MK" status --wait-ready --timeout "$WAIT_SECS" >/dev/null
log "microk8s $("$MK" version 2>/dev/null | head -n1)"

# --- add-on images, then add-ons ----------------------------------------------------------------
if [[ -f "${MKD}/microk8s-images.tar" ]]; then
  marker=/var/lib/skillsense/microk8s-images.sha256
  mkdir -p /var/lib/skillsense
  sha="$(sha256sum "${MKD}/microk8s-images.tar" | awk '{print $1}')"
  if [[ "$(cat "$marker" 2>/dev/null || true)" != "$sha" ]]; then
    log "importing MicroK8s add-on images"
    "$MK" images import < "${MKD}/microk8s-images.tar"
    printf '%s\n' "$sha" > "$marker"
  fi
else
  warn "no microk8s-images.tar: add-ons will try to pull images and fail without internet"
fi

if [[ -z "$DNS_SERVERS" ]]; then
  DNS_SERVERS="$(awk '/^nameserver/ {print $2}' /etc/resolv.conf | grep -v '^127\.' | paste -sd, - || true)"
fi
[[ -n "$DNS_SERVERS" ]] || die "no DNS servers found; pass --dns-servers"
[[ "$DNS_SERVERS" =~ ^[0-9a-fA-F.:,]+$ ]] || die "bad --dns-servers: $DNS_SERVERS"

enabled() { "$MK" status --format short 2>/dev/null | grep -qE "^(core/)?$1: enabled"; }
enabled dns || "$MK" enable "dns:${DNS_SERVERS}"
enabled hostpath-storage || "$MK" enable hostpath-storage
if [[ "$INGRESS" == 1 ]]; then enabled ingress || "$MK" enable ingress; fi

"$MK" kubectl wait --for=condition=Ready node --all --timeout="${WAIT_SECS}s"
"$MK" kubectl -n kube-system rollout status deploy/coredns --timeout="${WAIT_SECS}s"
"$MK" kubectl -n kube-system rollout status deploy/hostpath-provisioner --timeout="${WAIT_SECS}s"
"$MK" status

if [[ "$CLUSTER_ONLY" == 1 ]]; then
  log "cluster ready (--cluster-only). Join other nodes now, then run again without --cluster-only on node 1."
  exit 0
fi

log "running install-bundle.sh"
exec bash "${SCRIPT_DIR}/install-bundle.sh" --runtime microk8s --bundle "$BUNDLE_DIR" "${PASS[@]+"${PASS[@]}"}"
