# Release Steward: MVP Architecture

> **Know the risk before you release.** AI-powered release governance for regulated organizations (FinTech, banking, insurance).

## 1. What the MVP demonstrates

| Vision capability | Where it shows up |
|---|---|
| **Release analysis** | Release Details: changes, policy gates, approvals, audit trail |
| **Risk scoring** | Explainable 0–100 score. Every point traces back to a signal (Release Details, AI Analysis) |
| **Impact assessment** | Blast-radius map plus similar past incidents (AI Analysis) |
| **Deployment recommendations** | Approve / Approve with conditions / Block, with mitigations you can tick to see the projected score (AI Analysis) |
| **Proof of value** | DORA metrics, risky deploys stopped, AI prediction accuracy (Analytics) |

## 2. System architecture (target)

```
 ┌──────────── Sources ────────────┐     ┌────────────── Release Steward core ──────────────┐     ┌──── Surfaces ────┐
 │ GitHub / Azure DevOps (PRs,     │     │                                            │     │                  │
 │   diffs, authors)               │──┐  │  Ingestion     →  Signal store (Postgres)  │     │  Web app         │
 │ CI (tests, coverage)            │  │  │  (webhooks,       ReleaseSignals per       │     │  (this repo)     │
 │ Snyk / CodeQL / Trivy           │  ├─▶│   workers)        release candidate        │────▶│                  │
 │ Jira / ServiceNow (tickets, CAB)│  │  │        │                                   │     │  CI gate API     │
 │ PagerDuty (incident history)    │  │  │        ▼                                   │     │  GET /api/       │
 │ Service catalog (dependencies)  │──┘  │  Risk engine (deterministic, explainable)  │     │  releases/:id/   │
 └─────────────────────────────────┘     │  Policy engine (policy-as-code: SOX,       │     │  analysis        │
                                         │    PCI-DSS, DORA, internal rules)          │     │                  │
                                         │        │                                   │     │  Slack / Teams   │
                                         │        ▼                                   │     │  approvals       │
                                         │  AI layer (LLM, structured output):        │     │                  │
                                         │    narrative, recommendation, mitigations, │     │  Evidence pack   │
                                         │    incident similarity (embeddings), Q&A   │     │  (PDF for audit) │
                                         │        │                                   │     └──────────────────┘
                                         │        ▼                                   │
                                         │  Decision + immutable audit log            │
                                         └────────────────────────────────────────────┘
```

### Key design decisions

1. **The score is deterministic; the AI explains it.** Regulators and auditors need reproducible, explainable decisions. `lib/risk.ts` computes the score from signals with documented weights. The LLM never sets the score. It explains it, recommends actions and answers questions, grounded in the same data.
2. **Hard policy gates override the score.** A critical CVE blocks a production release whatever the score (see Identity Service in the demo). Policies are code, versioned and auditable.
3. **Every decision is evidence.** Approvals, AI output and policy results go to an append-only audit log and can be exported as an evidence pack (SOX, PCI-DSS, DORA ICT change records).
4. **The CI/CD gate is an API.** Pipelines call `GET /api/releases/:id/analysis` and fail the deploy when `gate === "fail"`. Release Steward governs; it doesn't replace your pipeline.

## 3. MVP scope (what is real vs. mocked)

| Layer | MVP | Production |
|---|---|---|
| UI | ✅ Real (Next.js 15, TypeScript, Tailwind v4) | Same |
| Risk engine (demo screens) | ✅ Real logic over mock data (`lib/risk.ts`) | Superseded by the Release Intelligence Engine |
| **Live mode** | ✅ Real: GitHub webhooks (auto-registered, HMAC-verified) + background sync → incremental import → re-assessment → open-PR scoring → SSE to the browser (`lib/live/`, `docs/DEPLOY.md`); Dashboard/Releases/Analytics/Release Details on real data | Multi-instance event bus (Redis), GitHub App instead of OAuth + repo hooks |
| **Deployment** | ✅ Docker Compose + Cloudflare tunnel (quick or named) with `deploy/start.ps1` and end-to-end checks | Managed cloud (Azure Container Apps) |
| **Assessment Delivery** | ✅ Real: PR comment, email (.eml), executive brief, CAB packet, audit evidence pack (ZIP + SHA-256 manifest), all rendered from the stored assessment document (`lib/delivery/`, `docs/DELIVERY.md`); API + PR workflow artifacts | Scheduled email sending, ServiceNow/Jira change sync |
| **Release Memory** | ✅ Real: decision snapshots, outcomes (manual + inferred), incident linkage, Similar Releases (`lib/memory/`, `docs/MEMORY.md`); shown in Release Details | History factor in scoring |
| **Dependency Graph Engine** | ✅ Real: impacted services, upstream/downstream from imported manifests + PRs (`lib/graph/`, `docs/GRAPH.md`); shown in Release Details | Service-mesh / tracing topology |
| **Release Intelligence Engine** | ✅ Real: deterministic, explainable assessments of imported releases (`lib/engine/`, `docs/ENGINE.md`) | Weights calibrated on incident outcomes |
| Policy engine | ✅ Real logic, inline rules | OPA/Rego or a YAML policy repo |
| AI layer | Templated from engine output (`lib/ai.ts`) | LLM with JSON schema = `AIAnalysis` type |
| Data | Mock (`lib/data.ts`) for the demo screens. **GitHub import is real**: OAuth, then local SQLite (`db/schema.sql`) | Postgres plus integration workers |
| GitHub integration | ✅ Real: OAuth, repo selection, PR/commit/release import (`docs/GITHUB_INTEGRATION.md`) | GitHub App + webhooks |
| Auth | None | SSO (Entra ID / Okta), RBAC by team |
| CI gate API | ✅ Real route over mock data | Same contract |

Swapping mock for real only touches `lib/`. Views consume the `Release`, `RiskAssessment` and `AIAnalysis` types.

## 4. Folder structure

```
releaseiq/
├── app/                              # Next.js App Router (thin routes)
│   ├── layout.tsx                    # AppShell (top bar + sidebar)
│   ├── globals.css                   # Tailwind v4 + design tokens (blue/navy/teal)
│   ├── page.tsx                      # Dashboard
│   ├── releases/
│   │   ├── page.tsx                  # Releases list
│   │   └── [id]/page.tsx             # Release details (static params)
│   ├── analysis/page.tsx             # AI Analysis (?id=rel-2481)
│   ├── analytics/page.tsx            # Analytics
│   ├── connect/page.tsx              # Connect Repository (GitHub OAuth + import)
│   ├── api/auth/github/{login,callback} # OAuth flow
│   ├── api/auth/{me,logout}
│   ├── api/github/repos/             # list the user's GitHub repos
│   ├── api/repositories/…            # connect, import, read PRs/commits/releases
│   ├── api/releases/[id]/analysis/   # CI/CD gate endpoint
│   │   └── route.ts
│   └── not-found.tsx
├── components/
│   ├── shell/                        # TopBar, Sidebar, PageHeader, CommandBar, Logo
│   ├── ui/                           # Card, Button, Badge, Avatar, Delta, Icon (inline SVG)
│   ├── charts/                       # Sparkline, LineChart, StackedBars, BarList, Donut, RiskGauge
│   ├── release/                      # ReleaseTable, Risk/Status/Recommendation badges
│   └── views/                        # One file per screen: all page UI lives here
│       ├── DashboardView.tsx
│       ├── ReleasesView.tsx
│       ├── ReleaseDetailView.tsx
│       ├── AnalysisView.tsx
│       └── AnalyticsView.tsx
├── db/schema.sql                     # SQLite schema (8 tables)
├── tests/importer.test.mts           # npm test
├── lib/
│   ├── db/{index,queries}.ts         # node:sqlite connection + typed queries
│   ├── memory/                       # Release Memory (snapshots, outcomes, incidents, similarity)
│   ├── graph/                        # Dependency Graph Engine (manifests → graph → impact)
│   ├── engine/                       # Release Intelligence Engine (attribution → signals → scoring → narrative v2 → store)
│   ├── server/                       # config, crypto, session, github client, importer, http
│   ├── api-types.ts                  # API response shapes
│   ├── types.ts                      # Domain model
│   ├── data.ts                       # Mock data layer (swap for integrations)
│   ├── risk.ts                       # Risk engine + policy evaluation
│   ├── ai.ts                         # AI analysis (template → LLM)
│   └── format.ts                     # Tone maps, cn()
├── docs/VISION.md
├── ARCHITECTURE.md
└── README.md
```

**Why views are separate from routes:** routes handle params and metadata. Views are plain components you can render in Storybook, tests or a static preview without Next.js.

## 5. Risk model (v1 weights)

Base 8, plus contributions (each capped), minus feature-flag coverage:

| Signal | Points |
|---|---|
| Change size | lines ÷ 250, max 15 |
| Coverage below 80% | 0.6 per pt, max 12 · regression 2 per pt, max 6 |
| Failing / flaky tests | 4 each, max 12 · 1 each, max 4 |
| Critical / high vulns | 20 each, max 40 · 3 each, max 9 |
| DB migrations | 6 each, max 12 |
| Config changes | 1.5 each, max 6 |
| Downstream services | 1.2 each, max 10 |
| Infra changes | +8 |
| Deploy-window conflict | +10 |
| Incidents (30d) | 3 each, max 9 |
| Low author familiarity | up to 8 |
| Behind feature flags | −0.15 per %, max −12 |

Bands: **Low** < 30 ≤ **Medium** < 55 ≤ **High** < 75 ≤ **Critical**.
Recommendation: Block if a security gate fails or score ≥ 75. Approve with conditions if any gate fails or score ≥ 40. Otherwise Approve.

## 6. Next steps after the MVP

1. GitHub + CI ingestion worker → real `ReleaseSignals`
2. LLM analysis with a structured-output schema, citations and an eval set from past incidents
3. Postgres + audit log + evidence-pack PDF export
4. Entra ID SSO, RBAC, Slack/Teams approvals
5. Weight calibration per customer (logistic regression on incident history)
