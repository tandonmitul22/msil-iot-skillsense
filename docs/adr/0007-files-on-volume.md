# ADR-7: Files on a mounted volume

- Status: Accepted
- Date: 2026-12-28

## Context
Uploads (Excel templates, attachments) need storage. The LAN has no S3.

## Decision
Store files on a Kubernetes persistent volume mounted into the backend (`SKILLSENSE_UPLOAD_DIR`, default `/data/uploads`). Add MinIO later only if object storage is needed.

## Consequences
- Same code on EC2 and LAN.
- Backups must include the volume as well as the database.
- Several backend replicas need a ReadWriteMany volume or MinIO.

## Alternative not taken
Amazon S3: AWS-only.
