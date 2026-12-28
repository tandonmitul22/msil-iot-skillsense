# Upgrade Skillsense (and k3s)

An upgrade is a new bundle installed with the same script as the first install.
Same steps on the EC2 (k3s) and the LAN (MicroK8s); only the arch and the values name differ.
Run everything on the box as root (`sudo -i`).

## Before you start

- [ ] Read the release notes of the new version: does it carry a database migration? Can it be undone?
- [ ] The current version works: `kubectl -n skillsense get pods` all `Running`.
- [ ] Note the current helm revision: `helm -n skillsense history skillsense --max 3`.
- [ ] Free disk at least 2x the bundle size: `df -h / /var/lib/rancher`.
- [ ] Users told about a short outage (EC2: one backend replica, so expect a minute of downtime).

## 1. Upload the new bundle

From the PC: `deploy\offline\push-to-ec2.ps1 -Bundle <new bundle>`.
LAN: copy the bundle and its `.sha256` to `/opt/skillsense/bundles/` by the plant's approved transfer
path, then `sha256sum -c` it.

## 2. Install it

```bash
V=0.2.0
cd /opt/skillsense/bundles && sha256sum -c skillsense-bundle-$V-arm64.tar.gz.sha256
tar --no-same-owner -xzf /opt/skillsense/bundles/skillsense-bundle-$V-arm64.tar.gz -C /opt/skillsense/releases
bash /opt/skillsense/releases/skillsense-bundle-$V-arm64/bootstrap/install-bundle.sh \
     --bundle /opt/skillsense/bundles/skillsense-bundle-$V-arm64.tar.gz --values ec2
```

Always run the install-bundle.sh that came in the NEW bundle. What it does on an upgrade:

1. checks both checksums and the arch;
2. imports only the image tars that are not already in containerd;
3. keeps the existing Secret and `/etc/skillsense/secrets.env` unchanged;
4. runs the chart's backup CronJob once (`pre-upgrade-<time>` Job) and stops if that fails;
5. runs `helm upgrade --install --atomic --wait`: if the new pods do not become ready in 15 minutes,
   helm rolls back to the previous revision by itself.

Dry run first if the change is large: add `--dry-run`. The rendered manifests go to
`/var/lib/skillsense/dry-run-skillsense.yaml`.

## 3. Check

```bash
helm -n skillsense history skillsense --max 3      # new revision "deployed"
kubectl -n skillsense get pods                      # all Running, recent AGE
cat /var/lib/skillsense/installed-version
```

Smoke test: log in, open one training, open one pathway. If anything is wrong: [rollback.md](rollback.md).

## 4. Clean up old bundles

Keep the current and the previous bundle (needed for rollback); delete older ones:

```bash
ls -1t /opt/skillsense/bundles/*.tar.gz | tail -n +3
ls -1dt /opt/skillsense/releases/skillsense-bundle-* | tail -n +3
```

Review the lists, then remove them with `rm`. Old images stay in containerd (they are pinned).
To free that space: `k3s crictl images`, then `k3s crictl rmi <image-id>` for images no release uses.

## Upgrade k3s itself

k3s versions are pinned in `deploy/offline/deps.lock`. A bundle with a newer k3s carries it in
`deps/k3s/`. To apply it:

1. Take a backup ([backup-restore.md](backup-restore.md)).
2. `bash /opt/skillsense/releases/skillsense-bundle-$V-arm64/bootstrap/install-k3s-airgap.sh`
   It sees the new binary and airgap archive, replaces them, re-runs the pinned `install.sh`
   (which restarts k3s) and waits for CoreDNS and Traefik. Pods restart; data on PVCs stays.
3. Check `k3s --version` and `kubectl get nodes`.

Move one minor version at a time (1.37 to 1.38, not 1.37 to 1.39).

## Rotate secrets

`/etc/skillsense/secrets.env` (root, 0600) feeds two Secrets, created only when they do not exist:

| Key in secrets.env | Kubernetes Secret | Used by |
|---|---|---|
| `DB_PASSWORD` | `skillsense-db`, key `password` | Postgres, backend, migrate, backup |
| every other key (`JWT_SECRET`, ...) | `skillsense-app`, one env var per key | backend, hr-sync |

So rotation is a manual, planned step. Run as root (`sudo -i`).

JWT secret (signs out every user):

```bash
sed -i "s/^JWT_SECRET=.*/JWT_SECRET=$(openssl rand -hex 32)/" /etc/skillsense/secrets.env
grep -v -e '^#' -e '^DB_PASSWORD=' -e '^$' /etc/skillsense/secrets.env > /run/app.env
kubectl -n skillsense create secret generic skillsense-app --from-env-file=/run/app.env \
  --dry-run=client -o yaml | kubectl apply -f -
rm -f /run/app.env
kubectl -n skillsense rollout restart deploy/skillsense-backend
```

Database password. Change it in Postgres FIRST, or the app loses the database. The new value
must be hex (it goes into `DATABASE_URL`):

```bash
NEW=$(openssl rand -hex 24)
kubectl -n skillsense exec skillsense-postgres-0 -- sh -c \
  "PGPASSWORD=\"\$POSTGRES_PASSWORD\" psql -h 127.0.0.1 -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\" -c \"ALTER USER \$POSTGRES_USER PASSWORD '$NEW'\""
sed -i "s/^DB_PASSWORD=.*/DB_PASSWORD=$NEW/" /etc/skillsense/secrets.env
printf '%s' "$NEW" > /run/db.pw
kubectl -n skillsense create secret generic skillsense-db --from-file=password=/run/db.pw \
  --dry-run=client -o yaml | kubectl apply -f -
rm -f /run/db.pw; unset NEW
kubectl -n skillsense rollout restart deploy/skillsense-backend
kubectl -n skillsense rollout restart statefulset/skillsense-postgres   # so its env shows the new value
```

Postgres reads `POSTGRES_PASSWORD` only when it first creates the database; the `ALTER USER`
is what changes the password. Then update the copy in the team password vault. On the LAN
with Patroni, the DBA runs the `ALTER USER`; you do the `sed` and `kubectl` lines (no postgres
restart).