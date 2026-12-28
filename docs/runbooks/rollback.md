# Roll back Skillsense

Run on the box as root (`sudo -i`). Same on the EC2 and the LAN.

## Decide first: app only, or app and data?

| Situation | What to do |
|---|---|
| New version misbehaves, release notes say no migration (or the migration only adds tables/columns) | Section 1: helm rollback. Data stays. |
| New version ran a migration that drops, renames or rewrites data | Section 1, then section 3: restore the `pre-upgrade-<time>` backup. Data written since the upgrade is lost. |
| helm says the release is `pending-upgrade` / `pending-install` | Section 2. |
| k3s upgrade broke the cluster | Section 4. |

`helm rollback` changes Kubernetes objects only. It does NOT undo database migrations.

## 1. Helm rollback (app)

```bash
helm -n skillsense history skillsense --max 10
# pick the last revision with STATUS "superseded" that worked, for example 4
helm -n skillsense rollback skillsense 4 --wait --timeout 15m
kubectl -n skillsense get pods
```

The old images are still in containerd: install-bundle.sh pins every image it imports, so
kubelet garbage collection does not remove them. If a pod still shows `ErrImageNeverPull`, import
the old bundle's images again:

```bash
bash /opt/skillsense/releases/skillsense-bundle-<old>-<arch>/bootstrap/install-bundle.sh \
     --bundle /opt/skillsense/releases/skillsense-bundle-<old>-<arch> --no-pre-backup
```

That command is also a full "roll forward to the old version" if helm history is lost: it installs
the old chart and values as a new revision.

Then write down what happened (version, time, symptom) in the release ticket.

## 2. Stuck pending release

A helm run that was cut off (SSH drop, reboot) leaves the release `pending-*`. install-bundle.sh
refuses to run on top of it.

```bash
helm -n skillsense history skillsense --max 5
# If an earlier revision is "deployed" or "superseded":
helm -n skillsense rollback skillsense <that revision> --wait --timeout 15m
# If this was the very first install and nothing ever deployed:
helm -n skillsense uninstall skillsense     # keeps PVCs and the Secret (not created by helm)
```

Then run install-bundle.sh again. Run long installs with `systemd-run` so an SSH drop cannot cut
them off ([connect-ec2.md](connect-ec2.md), troubleshooting).

## 3. Restore data from the pre-upgrade backup

Follow [backup-restore.md](backup-restore.md) section "Restore", using the dump made by the
`pre-upgrade-<time>` Job (newest file in the backup folder from just before the upgrade). Restore
AFTER the helm rollback, so the old app version starts against the old schema.

## 4. Roll back k3s

```bash
systemctl stop k3s
bash /opt/skillsense/releases/skillsense-bundle-<old>-<arch>/bootstrap/install-k3s-airgap.sh
```

The script puts back the old binary and airgap archive and re-runs the old `install.sh`.
Kubernetes does not support a downgrade across a minor version (1.38 to 1.37); there, restore the
EBS snapshot taken before the k3s upgrade instead (EC2: `aws ec2 create-volume --snapshot-id ...`,
swap the root volume; LAN: the plant's VM backup).

## Check after any rollback

```bash
helm -n skillsense status skillsense
kubectl -n skillsense get pods
```

Smoke test: log in, open one training, open one pathway.
