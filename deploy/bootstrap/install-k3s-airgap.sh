#!/usr/bin/env bash
# install-k3s-airgap.sh - install single-node k3s with NO internet on the dev EC2
# (RHEL 10, ARM64, 1.5 GB RAM, SELinux enforcing). Safe to run again: each step checks first.
#
# Run as root from an extracted bundle:
#   sudo bash /opt/skillsense/releases/skillsense-bundle-<v>-arm64/bootstrap/install-k3s-airgap.sh
#
# What it does, in order:
#   1. checks the pinned files in <bundle>/deps against deps/deps.lock (SHA-256)
#   2. adds a 2 GB swap file (/swapfile) and vm.swappiness=10, if no swap is active
#   3. disables nm-cloud-setup (breaks k3s pod routing on RHEL on EC2), tells NetworkManager to
#      leave CNI interfaces alone, opens firewalld for the pod/service ranges when firewalld runs
#   4. installs container-selinux (only if missing) and k3s-selinux from local RPMs when SELinux is on
#   5. places the k3s binary + airgap images, writes /etc/rancher/k3s/config.yaml
#      (metrics-server off, Traefik + local-path kept, kubelet memory reservations, secrets encryption)
#      and a Traefik HelmChartConfig: memory cap, HTTP -> HTTPS redirect
#   6. runs the pinned install.sh with INSTALL_K3S_SKIP_DOWNLOAD=true, only when something changed
#   7. waits for the node, CoreDNS and Traefik, then checks that plain HTTP gets a redirect
#
# Also caps the journal at 300 MB and container logs at 3 x 5 MiB each (30 GB disk).
#
# Options:
#   --bundle-dir DIR          bundle root (default: the folder above this script)
#   --swap-mb N               swap file size in MiB (default 2048)
#   --no-swap                 do not create swap
#   --skip-selinux            do not install SELinux RPMs (only when SELinux is disabled)
#   --no-traefik-tune         do not write the Traefik HelmChartConfig (memory cap + HTTP->HTTPS redirect)
#   --add-dummy-route         add a black-hole default route when the host has none (k3s needs one)
#   --continue-without-reboot go on after disabling nm-cloud-setup instead of asking for a reboot
#
# Tunables (env): K3S_SYSTEM_RESERVED, K3S_KUBE_RESERVED, K3S_EVICTION_HARD, K3S_MAX_PODS, WAIT_SECS
#
# Exit codes: 0 ok, 1 error, 2 usage, 10 reboot needed (then run the script again).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BUNDLE_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
SWAP_MB=2048
NO_SWAP=0
SKIP_SELINUX=0
TRAEFIK_TUNE=1
ADD_DUMMY_ROUTE=0
CONTINUE_WITHOUT_REBOOT=0

# 1.5 GB box: k3s server ~500 MiB (kube-reserved), OS ~128 MiB, keep 100 MiB before eviction.
# Leaves roughly 950 MiB allocatable for pods (Traefik, CoreDNS, local-path, Skillsense).
K3S_SYSTEM_RESERVED="${K3S_SYSTEM_RESERVED:-cpu=100m,memory=128Mi}"
K3S_KUBE_RESERVED="${K3S_KUBE_RESERVED:-cpu=200m,memory=256Mi}"
K3S_EVICTION_HARD="${K3S_EVICTION_HARD:-memory.available<100Mi,nodefs.available<10%,imagefs.available<10%}"
K3S_MAX_PODS="${K3S_MAX_PODS:-40}"
WAIT_SECS="${WAIT_SECS:-600}"

K3S_BIN=/usr/local/bin/k3s
K3S_CONFIG=/etc/rancher/k3s/config.yaml
K3S_IMAGES_DIR=/var/lib/rancher/k3s/agent/images
K3S_MANIFESTS_DIR=/var/lib/rancher/k3s/server/manifests
SWAPFILE=/swapfile

log()  { printf '[%s] %s\n' "$(date +%H:%M:%S)" "$*"; }
warn() { printf '[%s] WARN: %s\n' "$(date +%H:%M:%S)" "$*" >&2; }
die()  { printf '[%s] ERROR: %s\n' "$(date +%H:%M:%S)" "$*" >&2; exit 1; }

usage() { awk 'NR>1 && /^set -euo/ {exit} NR>1' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 2; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --bundle-dir) BUNDLE_DIR="$(cd "${2:?}" && pwd)"; shift 2 ;;
    --swap-mb) SWAP_MB="${2:?}"; shift 2 ;;
    --no-swap) NO_SWAP=1; shift ;;
    --skip-selinux) SKIP_SELINUX=1; shift ;;
    --no-traefik-tune) TRAEFIK_TUNE=0; shift ;;
    --add-dummy-route) ADD_DUMMY_ROUTE=1; shift ;;
    --continue-without-reboot) CONTINUE_WITHOUT_REBOOT=1; shift ;;
    -h|--help) usage ;;
    *) warn "unknown argument: $1"; usage ;;
  esac
done

[[ "$(id -u)" -eq 0 ]] || die "run as root (sudo bash $0)"
[[ "$SWAP_MB" =~ ^[0-9]+$ ]] || die "--swap-mb must be a number"

mkdir -p /var/log/skillsense
LOG_FILE="/var/log/skillsense/install-k3s-$(date +%Y%m%d-%H%M%S).log"
exec > >(tee -a "$LOG_FILE") 2>&1
log "log: $LOG_FILE"

case "$(uname -m)" in
  aarch64|arm64) ARCH=arm64 ;;
  x86_64|amd64) ARCH=amd64 ;;
  *) die "unsupported CPU: $(uname -m)" ;;
esac

# shellcheck disable=SC1091
. /etc/os-release
OS_MAJOR="${VERSION_ID%%.*}"
case "${ID:-}" in
  rhel|rocky|almalinux|centos) ;;
  *) warn "tested on RHEL 10; this host is ${PRETTY_NAME:-unknown}" ;;
esac
log "host: ${PRETTY_NAME:-?} ${ARCH}, $(awk '/MemTotal/ {printf "%d MiB RAM", $2/1024}' /proc/meminfo)"

DEPS="${BUNDLE_DIR}/deps"
LOCK="${DEPS}/deps.lock"
K3S_SRC="${DEPS}/k3s/${ARCH}/k3s"
AIRGAP_SRC="${DEPS}/k3s/${ARCH}/k3s-airgap-images-${ARCH}.tar.zst"
INSTALL_SH="${DEPS}/k3s/install.sh"

# --- 1. verify pinned files ---------------------------------------------------------------------
[[ -f "$LOCK" ]] || die "missing ${LOCK}; is ${BUNDLE_DIR} an extracted bundle?"
for f in "$K3S_SRC" "$AIRGAP_SRC" "$INSTALL_SH"; do [[ -f "$f" ]] || die "missing ${f} (bundle built with --no-k3s?)"; done
while read -r a sha dest _url; do
  [[ -z "$a" || "$a" == \#* ]] && continue
  [[ "$a" == noarch || "$a" == "$ARCH" ]] || continue
  [[ -f "${DEPS}/${dest}" ]] || continue
  got="$(sha256sum "${DEPS}/${dest}" | awk '{print $1}')"
  [[ "$got" == "$sha" ]] || die "SHA-256 mismatch for deps/${dest}"
done < "$LOCK"
log "pinned files verified"

CHANGED=0

# --- 2. swap ------------------------------------------------------------------------------------
if [[ "$NO_SWAP" == 0 ]]; then
  if [[ -n "$(swapon --show --noheadings 2>/dev/null)" ]]; then
    log "swap already active: $(swapon --show --noheadings | awk '{print $1" "$3}' | tr '\n' ' ')"
  else
    if [[ ! -f "$SWAPFILE" ]]; then
      rm -f "${SWAPFILE}.new"
      avail_mb="$(df -Pm / | awk 'NR==2 {print $4}')"
      (( avail_mb > SWAP_MB + 4096 )) || die "not enough disk for ${SWAP_MB} MiB swap (${avail_mb} MiB free on /)"
      log "creating ${SWAPFILE} (${SWAP_MB} MiB)"
      # dd, not fallocate: a swap file must have no holes. Built under .new so an interrupted run
      # never leaves a half-made /swapfile behind.
      ( umask 077; dd if=/dev/zero of="${SWAPFILE}.new" bs=1M count="$SWAP_MB" status=none )
      mkswap "${SWAPFILE}.new" >/dev/null
      mv -f "${SWAPFILE}.new" "$SWAPFILE"
    fi
    chmod 0600 "$SWAPFILE"
    if command -v selinuxenabled >/dev/null && selinuxenabled; then
      if command -v semanage >/dev/null; then
        semanage fcontext -a -t swapfile_t "$SWAPFILE" 2>/dev/null || semanage fcontext -m -t swapfile_t "$SWAPFILE"
        restorecon "$SWAPFILE"
      else
        chcon -t swapfile_t "$SWAPFILE"
      fi
    fi
    swapon "$SWAPFILE"
    log "swap on: ${SWAPFILE}"
  fi
  if [[ -f "$SWAPFILE" ]] && ! grep -qE "^[[:space:]]*${SWAPFILE}[[:space:]]" /etc/fstab; then
    echo "${SWAPFILE} none swap defaults 0 0" >> /etc/fstab
    log "added ${SWAPFILE} to /etc/fstab"
  fi
  printf 'vm.swappiness = 10\n' > /etc/sysctl.d/90-skillsense-swap.conf
  sysctl -q -p /etc/sysctl.d/90-skillsense-swap.conf
fi

# The journal defaults to 10 % of the disk (3 GB here); the box keeps 300 MB of it.
JOURNALD_CONF=/etc/systemd/journald.conf.d/90-skillsense.conf
if [[ "$(cat "$JOURNALD_CONF" 2>/dev/null || true)" != $'[Journal]\nSystemMaxUse=300M' ]]; then
  mkdir -p "$(dirname "$JOURNALD_CONF")"
  printf '[Journal]\nSystemMaxUse=300M\n' > "$JOURNALD_CONF"
  systemctl restart systemd-journald 2>/dev/null || true
  log "journal capped at 300 MB (${JOURNALD_CONF})"
fi

# --- 3. network prerequisites -------------------------------------------------------------------
if systemctl is-enabled nm-cloud-setup.service >/dev/null 2>&1 || systemctl is-enabled nm-cloud-setup.timer >/dev/null 2>&1; then
  log "disabling nm-cloud-setup (k3s docs: it breaks pod routing on RHEL)"
  systemctl disable --now nm-cloud-setup.timer nm-cloud-setup.service 2>/dev/null || true
  if [[ "$CONTINUE_WITHOUT_REBOOT" == 0 ]]; then
    warn "nm-cloud-setup was enabled. Reboot (sudo systemctl reboot), then run this script again."
    exit 10
  fi
fi

NM_CONF=/etc/NetworkManager/conf.d/90-k3s.conf
if [[ -d /etc/NetworkManager/conf.d ]]; then
  want='[keyfile]
unmanaged-devices=interface-name:cni0;interface-name:flannel*;interface-name:veth*'
  if [[ ! -f "$NM_CONF" ]] || [[ "$(cat "$NM_CONF")" != "$want" ]]; then
    printf '%s\n' "$want" > "$NM_CONF"
    systemctl reload NetworkManager 2>/dev/null || true
    log "NetworkManager told to ignore CNI interfaces"
  fi
fi

if systemctl is-active --quiet firewalld; then
  fw_changed=0
  for src in 10.42.0.0/16 10.43.0.0/16; do
    firewall-cmd --permanent --zone=trusted --query-source="$src" >/dev/null 2>&1 \
      || { firewall-cmd --permanent --zone=trusted --add-source="$src" >/dev/null; fw_changed=1; }
  done
  for port in 6443/tcp 80/tcp 443/tcp; do
    firewall-cmd --permanent --query-port="$port" >/dev/null 2>&1 \
      || { firewall-cmd --permanent --add-port="$port" >/dev/null; fw_changed=1; }
  done
  [[ "$fw_changed" == 0 ]] || { firewall-cmd --reload >/dev/null; log "firewalld: pod/service ranges trusted, 6443/80/443 open"; }
fi

if [[ -z "$(ip route show default 2>/dev/null)" ]]; then
  if [[ "$ADD_DUMMY_ROUTE" == 1 ]]; then
    ip link show dummy0 >/dev/null 2>&1 || ip link add dummy0 type dummy
    ip link set dummy0 up
    ip addr show dev dummy0 | grep -q 203.0.113.254 || ip addr add 203.0.113.254/31 dev dummy0
    ip route add default via 203.0.113.255 dev dummy0 metric 1000
    warn "added a black-hole default route (not persistent across reboot)"
  else
    die "no default route; k3s needs one. Re-run with --add-dummy-route (see k3s air-gap docs)."
  fi
fi

# --- 4. SELinux ---------------------------------------------------------------------------------
SELINUX_MODE="$(getenforce 2>/dev/null || echo Disabled)"
log "SELinux: ${SELINUX_MODE}"
if [[ "$SELINUX_MODE" != Disabled ]]; then
  [[ "$SKIP_SELINUX" == 0 ]] || die "--skip-selinux is only allowed when SELinux is disabled"
  RPM_DIR="${DEPS}/rpms/el${OS_MAJOR}"
  declare -a rpms=()
  if ! rpm -q container-selinux >/dev/null 2>&1; then
    f="$(ls "${RPM_DIR}"/container-selinux-*.noarch.rpm 2>/dev/null | head -n1 || true)"
    [[ -n "$f" ]] || die "container-selinux is not installed and no RPM in ${RPM_DIR}"
    rpms+=("$f")
  fi
  if ! rpm -q k3s-selinux >/dev/null 2>&1; then
    f="$(ls "${RPM_DIR}"/k3s-selinux-*.noarch.rpm 2>/dev/null | head -n1 || true)"
    [[ -n "$f" ]] || die "no k3s-selinux RPM for el${OS_MAJOR} in ${RPM_DIR}"
    rpms+=("$f")
  fi
  if [[ ${#rpms[@]} -gt 0 ]]; then
    log "installing local RPMs: ${rpms[*]##*/}"
    # Local files only: the box has no internet, so every repo is disabled.
    dnf install -y --disablerepo='*' --setopt=install_weak_deps=False "${rpms[@]}" \
      || die "RPM install failed. Usually a dependency (selinux-policy, policycoreutils) is missing or too old; copy those RPMs from a RHEL ${OS_MAJOR} mirror into ${RPM_DIR} and retry."
    CHANGED=1
  else
    log "container-selinux and k3s-selinux already installed"
  fi
fi

# --- 5. binary, airgap images, config -----------------------------------------------------------
same_file() { [[ -f "$2" ]] && [[ "$(sha256sum < "$1")" == "$(sha256sum < "$2")" ]]; }

if ! same_file "$K3S_SRC" "$K3S_BIN"; then
  install -m 0755 "$K3S_SRC" "$K3S_BIN"
  CHANGED=1
  log "k3s binary installed: $("$K3S_BIN" --version | sed -n 1p)"
fi

mkdir -p "$K3S_IMAGES_DIR"
AIRGAP_DST="${K3S_IMAGES_DIR}/$(basename "$AIRGAP_SRC")"
if ! same_file "$AIRGAP_SRC" "$AIRGAP_DST"; then
  # Only one k3s airgap archive at a time; the old one would be imported again on every start.
  find "$K3S_IMAGES_DIR" -maxdepth 1 -name 'k3s-airgap-images-*' ! -name "$(basename "$AIRGAP_SRC")" -delete
  install -m 0644 "$AIRGAP_SRC" "$AIRGAP_DST"
  CHANGED=1
  log "airgap images placed in ${K3S_IMAGES_DIR}"
fi

# RHEL 10 kernels ship without the xtables match modules (xt_conntrack, xt_comment, nft_compat)
# and without br_netfilter, so iptables-nft rules fail. Then run kube-proxy and flannel on native
# nftables, masquerade service traffic (no br_netfilter for same-bridge replies) and drop the
# iptables-only network policy controller.
NFT_ONLY=0
if ! modprobe -q xt_conntrack 2>/dev/null; then
  NFT_ONLY=1
  log "kernel has no xt_conntrack: using nftables kube-proxy, masquerade-all, no network policy controller"
  echo 'net.ipv4.ip_unprivileged_port_start = 80' > /etc/sysctl.d/90-skillsense-ports.conf
  sysctl -q -p /etc/sysctl.d/90-skillsense-ports.conf
fi

mkdir -p "$(dirname "$K3S_CONFIG")"
tmp_cfg="$(mktemp)"
{
  echo "# Managed by install-k3s-airgap.sh (Skillsense). Edit the script, not this file."
  echo 'write-kubeconfig-mode: "0600"'
  echo 'secrets-encryption: true'
  [[ "$SELINUX_MODE" != Disabled ]] && echo 'selinux: true'
  echo 'disable:'
  echo '  - metrics-server'
  [[ "$NFT_ONLY" == 1 ]] && echo '  - servicelb'
  echo 'kubelet-arg:'
  echo '  - "fail-swap-on=false"'
  echo "  - \"system-reserved=${K3S_SYSTEM_RESERVED}\""
  echo "  - \"kube-reserved=${K3S_KUBE_RESERVED}\""
  echo "  - \"eviction-hard=${K3S_EVICTION_HARD}\""
  echo '  - "image-gc-high-threshold=85"'
  echo '  - "image-gc-low-threshold=70"'
  echo '  - "container-log-max-size=5Mi"'
  echo '  - "container-log-max-files=3"'
  echo "  - \"max-pods=${K3S_MAX_PODS}\""
  if [[ "$NFT_ONLY" == 1 ]]; then
    echo 'disable-network-policy: true'
    echo 'kube-proxy-arg:'
    echo '  - "proxy-mode=nftables"'
    echo '  - "masquerade-all=true"'
  fi
} > "$tmp_cfg"
if [[ ! -f "$K3S_CONFIG" ]] || ! cmp -s "$tmp_cfg" "$K3S_CONFIG"; then
  install -m 0600 "$tmp_cfg" "$K3S_CONFIG"
  CHANGED=1
  log "wrote ${K3S_CONFIG}"
fi
rm -f "$tmp_cfg"

TRAEFIK_CFG="${K3S_MANIFESTS_DIR}/traefik-config.yaml"
if [[ "$TRAEFIK_TUNE" == 1 ]]; then
  mkdir -p "$K3S_MANIFESTS_DIR"
  cat > "${TRAEFIK_CFG}.new" <<'EOF'
# Managed by install-k3s-airgap.sh: small requests/limits for the 1.5 GB dev EC2, and
# HTTP -> HTTPS redirect (the Skillsense Ingress listens on websecure only).
# Keys checked against the Traefik chart k3s v1.37.4 ships (traefik-helm-chart 42.4.1).
apiVersion: helm.cattle.io/v1
kind: HelmChartConfig
metadata:
  name: traefik
  namespace: kube-system
spec:
  valuesContent: |-
    resources:
      requests:
        cpu: 50m
        memory: 64Mi
      limits:
        memory: 192Mi
EOF
  if [[ "$NFT_ONLY" == 1 ]]; then
    # No xtables: the portmap CNI plugin behind servicelb (klipper) cannot add hostPort rules.
    # Traefik listens on the node's own 80/443 instead (hostNetwork); servicelb is disabled and
    # net.ipv4.ip_unprivileged_port_start=80 lets the non-root Traefik bind them.
    cat >> "${TRAEFIK_CFG}.new" <<'EOF'
    hostNetwork: true
    service:
      type: ClusterIP
    updateStrategy:
      type: RollingUpdate
      rollingUpdate:
        maxUnavailable: 1
        maxSurge: 0
    ports:
      web:
        port: 80
        http:
          redirections:
            entryPoint:
              to: websecure
              scheme: https
              permanent: true
      websecure:
        port: 443
EOF
  else
    cat >> "${TRAEFIK_CFG}.new" <<'EOF'
    ports:
      web:
        http:
          redirections:
            entryPoint:
              to: websecure
              scheme: https
              permanent: true
EOF
  fi
  if cmp -s "${TRAEFIK_CFG}.new" "$TRAEFIK_CFG"; then rm -f "${TRAEFIK_CFG}.new"; else mv -f "${TRAEFIK_CFG}.new" "$TRAEFIK_CFG"; log "Traefik config written (memory cap, HTTPS redirect)"; fi
elif [[ -f "$TRAEFIK_CFG" ]]; then
  rm -f "$TRAEFIK_CFG"
fi

if [[ "$SELINUX_MODE" != Disabled ]]; then
  restorecon -R "$K3S_BIN" /etc/rancher /var/lib/rancher 2>/dev/null || true
fi

# --- 6. install / restart k3s -------------------------------------------------------------------
if [[ "$CHANGED" == 1 ]] || ! systemctl is-active --quiet k3s; then
  log "running pinned install.sh (INSTALL_K3S_SKIP_DOWNLOAD=true)"
  INSTALL_K3S_SKIP_DOWNLOAD=true INSTALL_K3S_SKIP_SELINUX_RPM=true sh "$INSTALL_SH"
  # install.sh only restarts k3s when its own unit files change; a new config.yaml needs a restart too.
  systemctl restart k3s
else
  log "k3s already installed and unchanged; not restarting"
fi

# --- 7. wait for the cluster --------------------------------------------------------------------
export KUBECONFIG=/etc/rancher/k3s/k3s.yaml
KC=("$K3S_BIN" kubectl)
deadline=$(( $(date +%s) + WAIT_SECS ))
until "${KC[@]}" get --raw /readyz >/dev/null 2>&1; do
  (( $(date +%s) < deadline )) || die "API server not ready after ${WAIT_SECS}s (journalctl -u k3s)"
  sleep 5
done
"${KC[@]}" wait --for=condition=Ready node --all --timeout="${WAIT_SECS}s"

wait_deploy() {
  local ns="$1" name="$2"
  until "${KC[@]}" -n "$ns" get deploy "$name" >/dev/null 2>&1; do
    (( $(date +%s) < deadline )) || die "deployment ${ns}/${name} did not appear in ${WAIT_SECS}s"
    sleep 5
  done
  "${KC[@]}" -n "$ns" rollout status deploy "$name" --timeout="${WAIT_SECS}s"
}
deadline=$(( $(date +%s) + WAIT_SECS ))
wait_deploy kube-system coredns
wait_deploy kube-system local-path-provisioner
wait_deploy kube-system traefik

# The HelmChartConfig above makes Traefik answer plain HTTP with a redirect to HTTPS. k3s
# applies it by re-running the Traefik chart, which can take a minute after the rollout.
if [[ "$TRAEFIK_TUNE" == 1 ]]; then
  node_ip="$(hostname -I 2>/dev/null | awk '{print $1}')"
  code=""
  for _ in $(seq 1 24); do
    code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 "http://${node_ip:-127.0.0.1}/" || true)"
    [[ "$code" == 301 || "$code" == 308 ]] && break
    sleep 5
  done
  case "$code" in
    301|308) log "HTTP -> HTTPS redirect active (http://${node_ip}/ answers ${code})" ;;
    *) warn "http://${node_ip}/ answered '${code}', not a redirect. Check: ${K3S_BIN} kubectl -n kube-system get helmchartconfig traefik -o yaml" ;;
  esac
fi

# helm (and kubectl under "sudo -i") read ~/.kube/config; point root's at the k3s kubeconfig.
if [[ ! -e /root/.kube/config ]]; then
  install -d -m 0700 /root/.kube
  ln -s /etc/rancher/k3s/k3s.yaml /root/.kube/config
  log "linked /root/.kube/config -> /etc/rancher/k3s/k3s.yaml"
fi

log "k3s ready"
"$K3S_BIN" --version | sed -n 1p
"${KC[@]}" get nodes -o wide
"${KC[@]}" -n kube-system get pods
free -m
swapon --show || true
cat <<EOF

Next:
  sudo bash ${SCRIPT_DIR}/install-bundle.sh --bundle ${BUNDLE_DIR} --values ec2
Notes:
  - kubeconfig: /etc/rancher/k3s/k3s.yaml (root only). sudo does not search /usr/local/bin on RHEL,
    so use: sudo /usr/local/bin/kubectl ...   or   sudo -i
  - log: ${LOG_FILE}
EOF
