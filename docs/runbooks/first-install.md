# First install on the dev EC2 (k3s, air-gapped)

Goal: an empty RHEL 10 EC2 with no internet ends up running Skillsense on single-node k3s.
Time: about 45 minutes, most of it upload and image import.
Connection details: [connect-ec2.md](connect-ec2.md).

## What runs where

| Step | Where | Script |
|---|---|---|
| A1 Download pinned k3s, helm, SELinux RPMs | Windows PC (internet) | `deploy\offline\fetch-deps.ps1` |
| A2 Get or build the bundle | GitHub release, or PC | CI `make-bundle.sh`, or `deploy\offline\make-bundle.ps1` |
| A3 Upload the bundle | PC to EC2 | `deploy\offline\push-to-ec2.ps1` |
| B1 Install k3s | EC2, root | `bootstrap/install-k3s-airgap.sh` |
| B2 Install Skillsense | EC2, root | `bootstrap/install-bundle.sh` |

## A. On the Windows PC

1. Download the pinned dependencies (about 750 MB; files already there and correct are skipped):

   ```powershell
   powershell -ExecutionPolicy Bypass -File D:\Skillsense\skillsense\deploy\offline\fetch-deps.ps1 -Arch arm64
   ```

   It stops on any SHA-256 mismatch. Versions and hashes are in `deploy\offline\deps.lock`.

2. Get the ARM64 bundle `skillsense-bundle-<version>-arm64.tar.gz` and its `.sha256`:
   - normal path: download both from the GitHub release (built by `release.yml` with `make-bundle.sh`);
   - local path, when you already have the image tars for arm64:

     ```powershell
     D:\Skillsense\skillsense\deploy\offline\make-bundle.ps1 -Version 0.1.0 -Arch arm64 -ImagesDir D:\Skillsense\out\images\arm64
     ```

3. Upload it (sign in to AWS first):

   ```powershell
   D:\Skillsense\skillsense\deploy\offline\push-to-ec2.ps1 -Bundle D:\Skillsense\skillsense\out\skillsense-bundle-0.1.0-arm64.tar.gz
   ```

   The file lands in `/opt/skillsense/bundles/` on the EC2, checked against its `.sha256`.

## B. On the EC2

Connect, then `sudo -i`. Set the version once:

```bash
V=0.1.0
B=/opt/skillsense/releases/skillsense-bundle-$V-arm64
```

1. Extract the bundle (install-bundle.sh would do this too; k3s needs it first):

   ```bash
   cd /opt/skillsense/bundles && sha256sum -c skillsense-bundle-$V-arm64.tar.gz.sha256
   mkdir -p /opt/skillsense/releases
   tar --no-same-owner -xzf skillsense-bundle-$V-arm64.tar.gz -C /opt/skillsense/releases
   cd $B && sha256sum --quiet -c SHA256SUMS && cat VERSION
   ```

2. Install k3s:

   ```bash
   bash $B/bootstrap/install-k3s-airgap.sh
   ```

   - Exit code 10 means it disabled `nm-cloud-setup` and needs a reboot: `systemctl reboot`,
     reconnect, run the same command again.
   - It adds a 2 GB `/swapfile`, keeps Traefik and local-path, turns metrics-server off, reserves
     memory for k3s and the OS, and installs `k3s-selinux` (plus `container-selinux` if missing).
   - It ends by printing nodes and kube-system pods. All must be `Running` (helm-install-traefik pods show `Completed`).

3. Optional: site settings that differ from `values-ec2.yaml` (for example a hostname) go in
   `/etc/skillsense/values-local.yaml` (root only). install-bundle.sh adds it after the values file.

4. Install Skillsense:

   ```bash
   bash $B/bootstrap/install-bundle.sh --bundle /opt/skillsense/bundles/skillsense-bundle-$V-arm64.tar.gz --values ec2
   ```

   First run only, it:
   - writes `/etc/skillsense/secrets.env` (root, 0600) with a random `DB_PASSWORD` and `JWT_SECRET`;
   - creates the Secrets the chart reads: `skillsense-db` (key `password`), `skillsense-app`
     (`JWT_SECRET`) and a self-signed `skillsense-tls` (browsers will warn until W3-1 puts a real cert in).

   Then it imports the images, runs `helm upgrade --install` and waits up to 15 minutes. The
   database migration Job runs after the first install and before every upgrade.

5. Store the secrets: copy the values from `/etc/skillsense/secrets.env` into the team password
   vault. Without them a restored database cannot be opened by the app.

## C. Check

```bash
kubectl -n skillsense get pods,svc,ingress,pvc
helm -n skillsense status skillsense
curl -sk -o /dev/null -w '%{http_code}\n' https://localhost/     # 200: frontend through Traefik
curl -s  -o /dev/null -w '%{http_code}\n' http://localhost/      # 301/308: redirect to HTTPS
free -m; swapon --show
```

Then from the PC, open the app through a port forward ([connect-ec2.md](connect-ec2.md) section 4).

## D. First platform admin (developer admin page)

Run once on the EC2. The command reads the password from stdin (12 or more characters), so it never shows in
shell history or the process list. `-i` keeps stdin open; type the password and press Enter:

```bash
kubectl -n skillsense exec -i deploy/skillsense-backend -c backend -- python -m app.cli create-admin --login <login> --name "<name>"
```

Then sign in at `https://<host>/#/admin` and add, in this order: the plant (it gets the standard roles), its
shops, the first staff account with the `central` role, then (after that user adds the categories) the HR CSV,
the area master and the catalogue. A second admin is made the same way.

## If something fails

| Symptom | Look at | Usual fix |
|---|---|---|
| `RPM install failed` | script output | `selinux-policy` on the AMI is older than `container-selinux` needs. Copy matching RPMs into `$B/deps/rpms/el10/` and re-run. |
| k3s does not start | `journalctl -u k3s -n 100` | SELinux denial: `ausearch -m avc -ts recent`. Memory: `free -m`. |
| Pods `Pending` | `kubectl -n skillsense describe pod <pod>` | `Insufficient memory`: requests in `values-ec2.yaml` are above about 950 MiB in total. |
| Pods `ErrImageNeverPull` / `ImagePullBackOff` | `k3s ctr -n k8s.io images ls \| grep skillsense` | Image missing from the bundle, or the chart's tag differs from the tar's tag. Rebuild the bundle. |
| `OOMKilled` | `kubectl describe pod` | Raise that pod's limit in `values-ec2.yaml` or lower another. |
| helm times out | `kubectl -n skillsense get events --sort-by=.lastTimestamp` | Fix the cause and run install-bundle.sh again. |

Every run is safe to repeat. Logs: `/var/log/skillsense/`.
