# ADR-3: Keep the React 19 + TS + Vite UI, served by Nginx

- Status: Accepted
- Date: 2026-12-28

## Context
The prototype UI (React 19, TypeScript, Vite, zustand) is built and has been reviewed. On-prem plants do not run the IoT SPACE micro-frontend shell.

## Decision
Move the prototype into `frontend/` unchanged. Wave 2 swaps the in-memory store for an API client; screens stay as they are. The production build is static files served by Nginx in the frontend pod.

## Consequences
- No UI rework.
- If the app later has to live inside IoT SPACE, it needs a wrapper then.

## Alternative not taken
Port to Webpack Module Federation + MUI + JS: weeks of rework, no gain on-prem.
