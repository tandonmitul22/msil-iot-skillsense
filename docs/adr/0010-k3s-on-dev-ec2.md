# ADR-10: k3s air-gapped on the 1.5 GB dev EC2, MicroK8s on the LAN, same Helm chart

- Status: Accepted. Amends ADR-5 for the dev EC2 only.
- Date: 2026-12-28

## Context
The dev EC2 (`i-0e894e7f7cc81f8c1`) is a t4g.small: 2 vCPU ARM64, 1.5 GB RAM, 30 GB, RHEL 10, private subnet, no internet. On 28 Dec the owner chose not to resize it. MicroK8s with its addons does not leave room for the app in 1.5 GB. The plant LAN keeps MicroK8s on RHEL 8 (3 nodes, x86_64, Nginx ingress, Patroni).

## Decision
- Dev EC2 runs k3s single node, installed air-gapped (k3s binary + airgap images tarball from the offline bundle), with its built-in Traefik ingress.
- The LAN runs MicroK8s with Nginx ingress.
- Both use the same Helm chart; `values-ec2.yaml` and `values-lan.yaml` select ingress class, storage class, sizes and replicas.
- Images are built for linux/arm64 (EC2) and linux/amd64 (LAN) (ADR-8).
- Memory budget on EC2: k3s about 500 MB, postgres up to 256 MiB, backend up to 256 MiB, frontend up to 32 MiB.

## Consequences
- The chart must work with both Traefik and Nginx ingress controllers (values switch the class and annotations).
- The EC2 is not a perfect LAN rehearsal; the LAN install drill (W3-6) runs on a fresh amd64 no-internet host.
- Tight memory: no extra pods (no monitoring stack) on the EC2.

## Alternatives not taken
- Resize the EC2 and run MicroK8s on both: costs more; owner declined for now.
- Docker Compose on EC2: differs from LAN (see ADR-5).
