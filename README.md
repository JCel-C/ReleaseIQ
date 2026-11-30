# ReleaseIQ MVP

**Know the risk before you release.** AI-powered release governance for regulated organizations.

## Run it

```bash
npm install
npm run dev
# open http://localhost:3000
```

Requires **Node 22.13+** (built-in SQLite). Runtime dependencies are just Next.js and React. Charts and icons are hand-made SVG.

## GitHub, CI and Docker

CI (types, tests, build), Docker image publishing to GHCR, and a **ReleaseIQ review comment on every PR**. See [docs/GITHUB_SETUP.md](./docs/GITHUB_SETUP.md). Run it in Docker: `docker compose up -d --build`.

## Connect GitHub

1. Create a GitHub OAuth App with callback `http://localhost:3000/api/auth/github/callback`
2. `copy .env.example .env.local` and fill in `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `SESSION_SECRET`
3. Open http://localhost:3000/connect

Imported data is stored locally in `data/releaseiq.db`. After every import, the **Release Intelligence Engine** scores each release (risk, confidence, impact, blast radius, rollback, recommendation) with stored explanations. See [docs/ENGINE.md](./docs/ENGINE.md). The **Dependency Graph Engine** works out what breaks if a release fails, from your repos' manifests and PRs, and shows it in Release Details. See [docs/GRAPH.md](./docs/GRAPH.md). **Release Memory** stores every decision, outcome and linked incident, and finds similar past releases. See [docs/MEMORY.md](./docs/MEMORY.md). **Live mode** keeps everything current: GitHub webhooks and a background sync feed the engine, and Dashboard, Releases, Analytics and Release Details update in real time. **Run it for demos and end-to-end testing on your desktop with Docker + a Cloudflare tunnel: [docs/DEPLOY.md](./docs/DEPLOY.md)** (`.\deploy\start.ps1`). **Assessment Delivery** renders the PR comment, email summary, executive brief, CAB packet and audit evidence pack from the one stored assessment. See [docs/DELIVERY.md](./docs/DELIVERY.md). Full details, schema and API: [docs/GITHUB_INTEGRATION.md](./docs/GITHUB_INTEGRATION.md).

## Ask ReleaseIQ

The **Ask ReleaseIQ** button in the top bar opens an assistant that answers questions about your releases, PRs, policy gates, approvals, incidents and trends, citing and linking the items it used. It runs on Claude with read-only tools over your own data (or the demo data if no repository is connected); it can't approve or change anything, and every question is written to the audit log. Set `ANTHROPIC_API_KEY` in `.env.local` to turn it on (signed-in users only, 60 questions per user per hour by default).

## Tests

```bash
npm test   # DB, importer (mocked GitHub API) and Release Intelligence Engine
```

## Demo script (5 minutes)

1. **Dashboard** (`/`): the AI briefing says what needs a decision. Point out the release pipeline, where every release has a risk score, policy gates and an AI recommendation.
2. **Release details** (`/releases/rel-2481`, Payments API): the explainable risk score, SOX/PCI-DSS/DORA policy gates, CAB approvals and the audit trail. Click **Approve with conditions** and watch the audit trail update.
3. **AI Analysis** (`/analysis?id=rel-2481`): the recommendation, confidence, blast radius and similar past incidents. **Tick mitigations** to watch the projected risk fall from 72 to Medium. Ask a suggested question.
4. Switch to **Identity Service** in the queue: a critical CVE blocks it regardless of score. Hard gates beat the AI.
5. **Analytics** (`/analytics`): risky deploys stopped, downtime cost avoided, DORA metrics, and how well the AI predicts risk (Critical releases are 43× more likely to cause an incident than Low).

## CI/CD gate

```bash
curl http://localhost:3000/api/releases/rel-2479/analysis
# → { "recommendation": "Block", "gate": "fail", ... }
```

See [ARCHITECTURE.md](./ARCHITECTURE.md) for the architecture, folder structure and risk model.
