# ADR-2: PostgreSQL 16

- Status: Accepted
- Date: 2026-12-28

## Context
Skillsense data is relational: people, stations, trainings, pathways, papers, batches and scores link to each other. Prodigi already runs PostgreSQL with Patroni on-prem.

## Decision
Use PostgreSQL 16. On the dev EC2 it runs as one pod with its own PVC. On the plant LAN it runs as a Patroni cluster.

## Consequences
- Foreign keys and constraints guard data quality.
- Ops staff on the LAN already know Postgres + Patroni.
- The EC2 pod must stay within 256 MiB, so Postgres memory settings are tuned down there.

## Alternative not taken
MongoDB (as in ProCheck): weak fit for linked data.
