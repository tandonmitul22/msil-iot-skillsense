# ADR-6: Local auth service in the backend

- Status: Accepted
- Date: 2026-12-28

## Context
Plants have no internet and no cloud identity service. Trainees sit exams on shared tablets.

## Decision
The backend issues its own JWTs. Passwords are stored as argon2 hashes. Tablet login by employee ID + OTP/QR comes later. Signing keys come from a Kubernetes Secret (ADR-9).

## Consequences
- Works the same on EC2 and LAN.
- The team owns auth security: hashing, token expiry, roles per endpoint and login rate limiting all need review (security pass W3-5).

## Alternative not taken
Amazon Cognito: AWS-only, breaks the LAN move.
