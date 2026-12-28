# Backup and restore

Run on the box as root (`sudo -i`). Names below are what the chart creates for release
`skillsense` in namespace `skillsense`:

| Object | Name |
|---|---|
| Postgres pod (EC2 only) | `skillsense-postgres-0` (StatefulSet `skillsense-postgres`) |
| Backend | Deployment `skillsense-backend` |
| Backup CronJob | `skillsense-backup`, 02:00 Asia/Kolkata, keeps the newest 7 dumps |
| Backup PVC | `skillsense-backup` (dumps named `skillsense-<UTC time>.dump`) |
| Uploads PVC | `skillsense-uploads` (mounted at `/data/uploads` in the backend) |

On k3s each PVC is a folder `/var/lib/rancher/k3s/storage/pvc-<id>_skillsense_<pvc name>/`.
On MicroK8s hostpath it is under `/var/snap/microk8s/common/default-storage/`.

```bash
BK=$(ls -d /var/lib/rancher/k3s/storage/*_skillsense_skillsense-backup)
UP=$(ls -d /var/lib/rancher/k3s/storage/*_skillsense_skillsense-uploads)
ls -lt "$BK" | head
```

## What is backed up

| Data | How |
|---|---|
| Database | CronJob `skillsense-backup` nightly. install-bundle.sh also runs it once before every upgrade (Job `pre-upgrade-<time>`). LAN: Patroni backups by the DBA. |
| Uploaded files | `tar` of the uploads PVC folder (below) |
| Secrets | `/etc/skillsense/secrets.env`: copy in the team password vault. Never in Git or a ticket. |
| Whole disk (dev EC2) | EBS snapshot (below). Plan: daily, keep 7. |

## Take a backup now

```bash
kubectl -n skillsense create job manual-$(date +%Y%m%d%H%M%S) --from=cronjob/skillsense-backup
kubectl -n skillsense get jobs --sort-by=.metadata.creationTimestamp | tail -n 3
ls -lt "$BK" | head -n 3
```

Uploaded files:

```bash
install -d -m 0700 /var/backups/skillsense
tar -czf /var/backups/skillsense/uploads-$(date +%Y%m%d-%H%M%S).tar.gz -C "$UP" .
```

## Copy backups off the box

The EC2 disk is not a backup. On the box, put a copy where `ec2-user` can read it:

```bash
install -m 0600 -o ec2-user "$BK/<file>.dump" ~ec2-user/
```

From the PC:

```powershell
scp -i D:\keys\msil-iot-sandbox.pem -o ProxyCommand="aws ec2-instance-connect open-tunnel --instance-id i-0e894e7f7cc81f8c1 --profile skillsense --region ap-south-1" ec2-user@i-0e894e7f7cc81f8c1:<file>.dump D:\Skillsense\backups\
```

Then delete the copy in `~ec2-user`. Dev holds masked sample data only; real data needs the
approved storage location instead of a PC folder.

## EBS snapshot (dev EC2)

From the PC:

```powershell
$vol = aws ec2 describe-instances --instance-ids i-0e894e7f7cc81f8c1 --profile skillsense --region ap-south-1 --query "Reservations[0].Instances[0].BlockDeviceMappings[0].Ebs.VolumeId" --output text
aws ec2 create-snapshot --volume-id $vol --description "skillsense dev $(Get-Date -Format yyyy-MM-dd)" --profile skillsense --region ap-south-1
```

A snapshot alone is only crash-consistent for Postgres; take a dump first (above).

## Restore the database (EC2, in-chart Postgres)

This overwrites the current data. Take a fresh backup of the current state first.
The dump must come from the same app version as the one running (roll the app back first if
needed: [rollback.md](rollback.md)).

```bash
F="$BK/<file>.dump"
kubectl -n skillsense scale deploy/skillsense-backend --replicas=0
kubectl -n skillsense patch cronjob/skillsense-backup -p '{"spec":{"suspend":true}}'
kubectl -n skillsense exec -i skillsense-postgres-0 -- sh -c \
  'PGPASSWORD="$POSTGRES_PASSWORD" pg_restore -h 127.0.0.1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --no-owner --no-privileges --exit-on-error' < "$F"
kubectl -n skillsense patch cronjob/skillsense-backup -p '{"spec":{"suspend":false}}'
kubectl -n skillsense scale deploy/skillsense-backend --replicas=1
kubectl -n skillsense rollout status deploy/skillsense-backend
```

LAN (Patroni): hand the dump to the DBA, who restores it with `pg_restore --no-owner`.

## Restore uploaded files

```bash
kubectl -n skillsense scale deploy/skillsense-backend --replicas=0
tar -xzf /var/backups/skillsense/uploads-<time>.tar.gz -C "$UP"
chown -R 10001:10001 "$UP"     # backend uid/gid
kubectl -n skillsense scale deploy/skillsense-backend --replicas=1
```

## Monthly restore drill

Proves the newest dump can be read, without touching live data. On the 1.5 GB EC2 run it outside
working hours: a second database adds memory load for a few minutes.

```bash
F=$(ls -1t "$BK"/*.dump | head -n1); echo "$F"
PG='PGPASSWORD="$POSTGRES_PASSWORD"; export PGPASSWORD; '
kubectl -n skillsense exec skillsense-postgres-0 -- sh -c "$PG"'createdb -h 127.0.0.1 -U "$POSTGRES_USER" restore_drill'
kubectl -n skillsense exec -i skillsense-postgres-0 -- sh -c "$PG"'pg_restore -h 127.0.0.1 -U "$POSTGRES_USER" -d restore_drill --no-owner --exit-on-error' < "$F"
kubectl -n skillsense exec skillsense-postgres-0 -- sh -c "$PG"'psql -h 127.0.0.1 -U "$POSTGRES_USER" -d restore_drill -c "analyze" -c "select relname, n_live_tup from pg_stat_user_tables order by 1"'
kubectl -n skillsense exec skillsense-postgres-0 -- sh -c "$PG"'dropdb -h 127.0.0.1 -U "$POSTGRES_USER" restore_drill'
```

Record the date, dump file, table counts and who ran it in the drill log.
