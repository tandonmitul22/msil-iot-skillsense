# ADR-8: Images built once, shipped as an offline bundle

- Status: Accepted
- Date: 2026-12-28

## Context
Plant servers and the dev EC2 have no internet and no container registry.

## Decision
On each `v*` tag, GitHub Actions (`.github/workflows/release.yml`) builds the frontend and backend images once per architecture (linux/amd64, linux/arm64) with buildx, saves them with `docker save` to `.tar`, packages the chart to `.tgz`, and runs `deploy/offline/make-bundle.sh` to make one bundle per architecture. Bundles are attached to the GitHub release. Install imports the tars into the cluster's containerd; nothing is pulled at install time.

## Consequences
- The same bytes run on EC2 and LAN.
- Bundles are large; each architecture has its own so a site downloads only what it runs.
- Images use fixed version tags, never `latest`.

## Alternative not taken
Pull from a registry on the LAN: there is no registry there.
