# ADR-5: One Helm chart, same chart on EC2 and LAN

- Status: Accepted. The EC2 cluster type is amended by ADR-10 (k3s instead of MicroK8s on EC2).
- Date: 2026-12-28

## Context
Kubernetes with Helm is the plant pattern at MSIL. Moving from the dev EC2 to the plant LAN must not mean rebuilding the deployment.

## Decision
Ship one chart, `deploy/helm/skillsense` (ingress, frontend, backend, postgres, jobs). Only `deploy/values-ec2.yaml` and `deploy/values-lan.yaml` differ: ingress class, sizes, replicas, storage class, hostnames.

## Consequences
- Moving to the LAN means writing one values file.
- The chart must avoid cluster-specific features beyond what values can switch.

## Alternative not taken
Docker Compose on EC2: differs from LAN, so the move would be redone.
