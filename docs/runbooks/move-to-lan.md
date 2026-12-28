# Move to the plant LAN (MicroK8s)

The same chart and the same images run on the LAN. What changes: the CPU (x86_64), the
Kubernetes flavour (MicroK8s 1.30 instead of k3s), the ingress (Nginx instead of Traefik), the
database (Patroni run by the DBA instead of one Postgres pod) and the values file
(`values-lan.yaml`).

| Item | Dev EC2 | Plant LAN |
|---|---|---|
| OS / CPU | RHEL 10, arm64 | RHEL 8, x86_64 (amd64) |
| Cluster | k3s, 1 node | MicroK8s 1.30, 3 nodes |
| Cluster script | `install-k3s-airgap.sh` | `install-microk8s-offline.sh` |
| App script | `install-bundle.sh --values ec2` | `install-bundle.sh --values lan` (called by the MicroK8s script) |
| Ingress | Traefik (k3s built-in) | ingress-nginx (MicroK8s add-on) |
| Storage class | `local-path` | a ReadWriteMany class from plant IT (uploads are shared by 2 backend replicas), set in `values-local.yaml` |
| Database | Postgres pod in the chart | Patroni (DBA); the chart's Postgres off in `values-lan.yaml` |
| Bundle | `skillsense-bundle-<v>-arm64.tar.gz` | `skillsense-bundle-<v>-amd64.tar.gz`, built with `--no-k3s --with-microk8s-images` |

## 1. Ask plant IT for (before the visit)

- [ ] 3 RHEL 8 x86_64 servers, sizes per `values-lan.yaml`, time synced (chrony), fixed IPs, hostnames in DNS.
- [ ] `snapd` RPM installed and `snapd.socket` enabled on each (from EPEL 8; the servers cannot reach EPEL).
- [ ] Ports open between the nodes: 16443/tcp (API), 10250/tcp (kubelet), 25000/tcp (cluster agent),
      19001/tcp (dqlite), 4789/udp (Calico VXLAN). From users: 443/tcp (and 80/tcp for redirect).
- [ ] Plant DNS server IPs (CoreDNS forwards to them).
- [ ] A ReadWriteMany storage class (for example NFS) reachable from all 3 nodes, for the uploads and backup volumes.
- [ ] A Patroni endpoint (host or VIP, port), database `skillsense`, user `skillsense` and its password from the DBA.
- [ ] TLS certificate and key for the app hostname, from the plant CA.
- [ ] An approved way to bring files in (file share or scanned USB) and root/sudo on the servers.

## 2. Build the LAN bundle (CI, has internet)

The release workflow runs on an amd64 runner:

```bash
deploy/offline/make-bundle.sh --version "$V" --arch amd64 \
  --images-dir out/images/amd64 --fetch-deps --no-k3s --with-microk8s-images --strict
```

`--with-microk8s-images` installs MicroK8s 1.30 on the throw-away runner, enables dns,
hostpath-storage and ingress, and exports their images into `deps/microk8s/microk8s-images.tar`.
`snap download` adds the microk8s, core20 and snapd snaps with their `.assert` signature files.

## 3. Rehearse on a fresh no-internet EC2 (wave 3, W3-6)

Launch an x86_64 RHEL 8 EC2 in a private subnet with no NAT, install `snapd` from a local RPM,
then follow sections 4 to 6 exactly. Fix the runbook where reality differs.

## 4. Bring the bundle in

Copy `skillsense-bundle-<v>-amd64.tar.gz` and its `.sha256` to `/opt/skillsense/bundles/` on node 1.
On node 1, as root:

```bash
V=<version>
cd /opt/skillsense/bundles && sha256sum -c skillsense-bundle-$V-amd64.tar.gz.sha256
mkdir -p /opt/skillsense/releases
tar --no-same-owner -xzf skillsense-bundle-$V-amd64.tar.gz -C /opt/skillsense/releases
B=/opt/skillsense/releases/skillsense-bundle-$V-amd64
```

Copy the same bundle to nodes 2 and 3 (they need the snaps).

## 5. Build the cluster

1. On every node: `bash $B/bootstrap/install-microk8s-offline.sh --cluster-only --dns-servers <ip1>,<ip2>`
2. On node 1: `microk8s add-node` prints a `microk8s join ...` line. Run that line on node 2.
   Run `microk8s add-node` again for node 3 (each token works once).
3. On node 1: `microk8s kubectl get nodes` shows 3 nodes `Ready`.

## 6. Install Skillsense

All on node 1, as root.

1. Site values. `values-lan.yaml` carries `change-me` placeholders; install-bundle.sh refuses to
   install while any is left in the rendered chart. Put the real values in
   `/etc/skillsense/values-local.yaml` (root, 0600), for example:

   ```yaml
   persistence:
     storageClass: <RWX class, e.g. the plant NFS class>   # microk8s-hostpath is node-local: not for 2 replicas
   database:
     host: <Patroni primary VIP or HAProxy name>
     sslmode: require
   ingress:
     host: skillsense.<plant domain>
   networkPolicy:
     databaseCIDRs:
       - <Patroni/HAProxy addresses>/32
   ```

2. Secrets file, BEFORE the first install (the DB password comes from the DBA):

   ```bash
   install -d -m 0700 /etc/skillsense
   umask 077
   cat > /etc/skillsense/secrets.env <<EOF
   DB_PASSWORD=<from the DBA; letters, digits, . _ ~ - only>
   JWT_SECRET=$(openssl rand -hex 32)
   EOF
   ```

   install-bundle.sh turns `DB_PASSWORD` into Secret `skillsense-db` (key `password`) and every
   other key into Secret `skillsense-app`. If the file is absent it generates a random
   `DB_PASSWORD`, which Patroni would not know.

3. TLS from the plant CA (no self-signed cert is made on the LAN):

   ```bash
   microk8s kubectl create namespace skillsense
   microk8s kubectl -n skillsense create secret tls skillsense-tls --cert=<crt file> --key=<key file>
   ```

4. Dry run, then the real run:

   ```bash
   bash $B/bootstrap/install-microk8s-offline.sh --dns-servers <ip1>,<ip2> --dry-run
   bash $B/bootstrap/install-microk8s-offline.sh --dns-servers <ip1>,<ip2>
   ```

   It imports the add-on images and the app images (to all nodes), then runs
   `install-bundle.sh --runtime microk8s --values lan`. The migrate Job runs before install,
   against Patroni.
## 7. Move data from the dev EC2 (only if asked)

Dev holds masked sample data, so the LAN usually starts from the seed. If the plant wants the dev
data: dump on the EC2 ([backup-restore.md](backup-restore.md)), bring the file in like the bundle,
and the DBA restores it into Patroni with `pg_restore --no-owner`. Dump and app must be the same version.

## 8. Hand-over checks

- [ ] `microk8s kubectl -n skillsense get pods -o wide`: all `Running`, spread over the nodes.
- [ ] `https://<hostname>/` from a plant PC and a Zebra tablet; certificate trusted.
- [ ] Login, one training, one pathway, one exam sitting.
- [ ] Backups: DBA confirms Patroni backups; uploads PVC backup scheduled.
- [ ] Rollback tested once ([rollback.md](rollback.md) section 1).
- [ ] Secrets in the plant's password vault.
