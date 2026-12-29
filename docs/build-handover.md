# Skillsense build: handover (2026-12-29, 15:40 IST)

Read this first in a new chat. Then read the newest reports in `reports/`.

## Where things are

| Item | Value |
|---|---|
| Code | `D:\Skillsense\skillsense` (git, branch `main`) |
| Last commit | `be00fda` (pushed) |
| GitHub | https://github.com/tandonmitul22/msil-iot-skillsense (private; move to the org later) |
| Old prototype | `D:\Skillsense\skillsense-prototype` (local mode, demo data) |
| Plan | `docs/build/build-deploy-plan.md` |
| Briefs | `wave1-brief.md` ... `wave5b-brief.md` |
| Reports | `reports/W*.md`, last: `W5.md`, `W5b.md`, `W5-review.md` |

## Done

| Wave | What | Report |
|---|---|---|
| 1 | Schema, API spec, repo + CI, Docker + Helm, k3s offline install, tests | `W1-*.md` |
| 2 / 2b | 14 backend modules, screens wired to the API, CI bundle, HTTPS, jobs, wiring, HR delta sync | `W2-*.md` |
| 3 | First deploy on the EC2 (k3s, nftables fixes) | in chat; commit `b5459d3` |
| 4 | Api-mode build with no prototype controls; developer admin page `#/admin` with own login; admin API (migration 0008) | `W4-B.md`, commit `509e696` |
| 5 | Strict server ids, no demo data in the api build, uploads to the server, readable errors | `W5.md`, `b3449ea` |
| 5b | HR profile columns (0009), enterprise flag in Add/Edit training (0010), View PDF/PPTX (pptx-preview, offline), pathway needs >= 1 training, station codes per plant in admin only (0011) | `W5b.md` |
| Review | 2 fix commits: demo `join` trigger gone, notice/roster ids, upload cap setting, LAN ingress 60m | `W5-review.md` |
| Hot fixes | Blank screen after sign-in (wait for org load) `d5cc946`; `join` fallback `02c065e`; paper page "Not found" `c368020` | - |

## Local test stack (this PC, no Docker)

| Part | How |
|---|---|
| DB + backend | `C:\Users\878035\.kiro\crew\scratch\56fd524f\venv\Scripts\python.exe C:\Users\878035\.kiro\crew\scratch\56fd524f\local\run_backend.py` (pgserver PostgreSQL, migrations, uvicorn on 127.0.0.1:8000). Set `LOCAL_ADMIN_PASSWORD` to create admin `admin` on an empty DB. |
| Screens | `cd frontend; npx vite build --mode api` then `npx vite preview --port 5191 --host 127.0.0.1 --strictPort` (proxies `/api` to :8000) |
| App | http://127.0.0.1:5191 |
| Admin | http://127.0.0.1:5191/#/admin |
| Data | Flushed at 15:35 on 29 Dec: empty DB, no uploads, admin only |

Warning: the scratch folder above belongs to the old chat and may be cleaned up. If it is gone, make a new venv with
`backend/requirements-dev.txt` + `pgserver`, and copy `run_backend.py` logic (it is short: start pgserver, create DB
`skillsense`, set `DATABASE_URL`, `JWT_SECRET`, `SKILLSENSE_REFRESH_COOKIE_SECURE=false`, `SKILLSENSE_UPLOAD_DIR`,
run alembic `upgrade head`, create admin, run uvicorn).

## EC2 (dev box)

| Item | Value |
|---|---|
| Instance | `i-0e894e7f7cc81f8c1`, t4g.small (1.5 GB RAM + 2 GB swap), RHEL 10, arm64, private subnet, no internet |
| Access | PEM `D:\keys\msil-iot-sandbox.pem` via EC2 Instance Connect Endpoint, profile `skillsense`, region `ap-south-1` |
| Tunnel | `ssh -i D:\keys\msil-iot-sandbox.pem -o ProxyCommand="aws ec2-instance-connect open-tunnel --instance-id i-0e894e7f7cc81f8c1 --profile skillsense --region ap-south-1" -N -L 8443:localhost:443 ec2-user@i-0e894e7f7cc81f8c1`, then https://localhost:8443 (1 h limit) |
| Running build | `509e696` (old: has the pathway/assessment id bugs). Admin `admin` exists there. |
| Secrets | `/etc/skillsense/secrets.env` on the EC2 (copy to the team vault) |
| Deploy | Download CI artifact `bundle-arm64` to `D:\Skillsense\`, upload to the EC2, run the install script (runbooks in `docs/runbooks/`) |

## Next steps

1. User tests locally (admin: plant, shops, central user; app: categories, training + PDF/PPTX View, pathway, paper, assessment).
2. Open decisions from the review (my picks in brackets):
   1. "API" scoring method fetches no scores [hide it for now]
   2. `notifyRoles` notices live only in the browser [save them on the server]
   3. `adoptTraining` copy loses slides on reload [copy slide files too]
   4. Floor-category list in `store/stations.ts` duplicates the backend [server only]
3. Browser checks still open: PDF View behind nginx CSP (`object-src blob:`?), PPTX viewer on real MSIL decks.
4. CI bundle for `be00fda` -> user downloads `bundle-arm64` -> deploy to the EC2.
5. Later: LAN move (amd64 + MicroK8s bundle on release tags), VAPT, trainer sign-off, off-box backups (S3 or LAN share), real HR feed column map (`SKILLSENSE_HR_COLUMN_MAP`, `docs/hr-feed.md`).

## Working rules for this project

- Host RAM is low (often 2-3 GB free). One heavy command at a time, targeted tests, no browser in agents.
- A new agent needs ~2.9 GB free; the gateway queues it until then.
- Back up / tag before big changes. Commit locally, push to `main` after checks.
- Production build: no demo data, no prototype controls, no hard-coded plant/shop values.
