# Release Steward security overview

What protects customer data, where it lives in the code, and how it's checked. Written so it can answer most of a customer's security questionnaire; the public summary is the Security page (`/legal/security`).

| Area | Controls | Where |
|---|---|---|
| **Identity** | Sign-in with GitHub or Microsoft Entra ID (no Release Steward passwords). MFA on every login (Microsoft MFA or TOTP; recovery codes stored hashed). Sessions: browser session, 30 min idle, 12 h max. 5 wrong codes end an attempt; 10 in 15 min pause the account | `lib/auth/`, `docs/LOGIN.md` |
| **Authorisation** | Roles per organisation; admin-only changes to repositories, policies, team, billing; owner-only deletion; platform console only for `PLATFORM_ADMINS`. Approvals bound to an assessment's input hash; segregation of duties policy | `lib/team.ts`, `lib/server/http.ts`, `lib/governance/` |
| **Tenant isolation** | One organisation per workspace; every query scoped to the workspace id; tests check one organisation never sees another's data | `tests/org.test.mts`, `tests/privacy.test.mts` |
| **Encryption** | TLS in transit (Cloudflare). Connector tokens and secrets encrypted at rest (AES-256-GCM, `SESSION_SECRET`), never returned by the API. Backups gzip + AES-256-GCM (`BACKUP_KEY`) | `lib/server/crypto.ts`, `lib/backup/` |
| **Audit** | Hash-chained, tamper-evident audit log of significant actions; verification on the Audit screen and in every backup. Deleting an organisation keeps sealed chain links | `lib/governance/audit.ts`, `docs/DATA_RIGHTS.md` |
| **Application security** | CSP (self + GitHub avatars), HSTS, no framing, nosniff, strict referrer; signed GitHub and Stripe webhooks; per-IP rate limits on public endpoints; input validation on every route | `lib/server/securityHeaders.ts`, `lib/server/rateLimit.ts` |
| **Secure development** | Every change by pull request: type check, 260+ tests, production build, secret scan, dependency audit, CodeQL (security-extended) and Release Steward's own risk review. Actions pinned to commit SHAs; workflows with least-privilege permissions; `npm ci` from the lockfile | `.github/workflows/`, `tests/security.test.mts` |
| **Vulnerability management** | Dependabot (npm, actions, Docker base image) weekly plus security advisories; GitHub secret scanning with push protection; `npm run audit:deps`. Targets below | `.github/dependabot.yml` |
| **Resilience** | Daily encrypted backups, integrity- and audit-chain-checked, 14 kept, off-machine copy; restore tested monthly | `lib/backup/`, `docs/DEPLOY.md` §6 |
| **Monitoring** | Error tracking (scrubbed), health checks (public URL, backups, sync, error rate), alerts to chat, external heartbeat | `lib/monitoring/`, `docs/MONITORING.md` |
| **Privacy** | Data export and organisation deletion; no analytics or ad trackers; sub-processors listed publicly | `lib/privacy/`, `/legal/*` |
| **Incidents** | Written plan; customers told within 48 hours of a personal-information breach | [`INCIDENT_RESPONSE.md`](INCIDENT_RESPONSE.md) |
| **Access to production** | Named people, MFA everywhere, quarterly review, leavers removed the same day | [`ACCESS_CONTROL.md`](ACCESS_CONTROL.md) |

## Vulnerability fix targets

From the moment a vulnerability affecting Release Steward is known (advisory, report or scan):

| Severity (CVSS) | Fix or mitigate within |
|---|---|
| Critical (9.0+) | 2 days |
| High (7.0–8.9) | 7 days |
| Medium (4.0–6.9) | 30 days |
| Low | Next planned update |

A finding that doesn't apply (for example, a build-time-only path that never sees untrusted input) is recorded with the reason instead. Dependency advisories in production dependencies at high or critical fail CI (`npm run audit:deps`).

Current exception: none. (Next.js 15 bundles PostCSS 8.4; `package.json` overrides it to a patched 8.5 until Next.js ships one.)

## Independent testing

Before the first regulated customer goes live, and then once a year, an independent penetration test covers the web app, the APIs, authentication and tenant isolation. Findings follow the targets above; the summary letter is available to customers under NDA.

## Still to do (tracked)

- Finish moving production from the PC to Azure South Africa North (`docs/AZURE.md`, moving day).
- First independent penetration test.
- Staging environment (the Azure template supports it; `docs/AZURE.md`).
