# Dependency Graph Engine (v1.0.0)

Answers **"what breaks if this release fails?"** from your imported repositories and pull requests.

For a release of service *X* it determines:
- **Impacted services:** everything downstream of *X*, direct and transitive, ranked by likelihood
- **Upstream dependencies:** what *X* depends on (services, libraries, external providers)
- **Downstream dependencies:** what depends on *X*, with the path the failure travels

It's shown in **Release Details → "What breaks if this release fails"**, and the AI Analysis blast radius uses the same engine.

---

## 1. Where the edges come from

Edge direction: **`A → B` means A depends on B**. If B fails, A is affected.

| Signal (strongest first) | Source file(s) | Edge type | Confidence |
|---|---|---|---|
| **Declared**: Release Steward declaration | `.releasesteward.yml` (`dependsOn`, `criticality`, `audience`) | as declared | 0.95 |
| **Declared**: Backstage catalog | `catalog-info.yaml` (`dependsOn`, `consumesApis` ↔ `providesApis`) | runtime / data / api | 0.95 |
| **Manifest**: internal package | `package.json`, `go.mod`, `requirements.txt`, `pom.xml` where the dependency is published by another connected repo | library | 0.90 |
| **Manifest**: client package | e.g. `@contoso/ledger-client`, matched to `ledger` / `ledger-core` | api | 0.75 |
| **Manifest**: external service | Stripe, PostgreSQL, Redis, Kafka, RabbitMQ, MongoDB, Elasticsearch, Twilio, SendGrid, AWS, Azure | api / data / event / runtime | 0.85 |
| **Inferred**: PR mentions | A PR in repo A mentions connected service B by name. `api` if it talks about clients, endpoints or webhooks | api / runtime | 0.35, +0.1 per extra PR, max 0.7 |

- **Merging:** duplicate `A → B` edges keep the strongest source and type. Independent sources reinforce each other: `1 − (1−a)(1−b)`, capped at 0.99. Evidence is kept (file, PR number, detail).
- Services that are **declared but not connected** still appear as nodes (`connected: false`), so the graph extends beyond the repos you've imported.
- `devDependencies`, Go `// indirect` and Maven `test` scope are ignored, because they aren't runtime dependencies.

### Optional `.releasesteward.yml` (most accurate)

```yaml
service: payments-api
criticality: high          # high | medium | low
audience: All payments     # shown as "who is affected"
dependsOn:
  - ledger-core: api
  - identity-svc: api
  - stripe (external): api
  - postgres (external): data
```

## 2. Impact analysis

```
likelihood(direct dependent)   = releaseFactor × edge.confidence
likelihood(next hop)           = likelihood(parent) × edge.confidence × 0.8
level                          = High ≥ 0.55 · Medium ≥ 0.30 · Low
```

- **Release factor** comes from the release's own Release Intelligence assessment:
  - breaking change or Critical risk: 1.0
  - API change or High risk: 0.9
  - schema or data change: 0.85
  - Medium risk: 0.75
  - Low risk: 0.6
- **Strongest-path search** up to 3 hops. Each service keeps its most likely path, and cycles are safe.
- **Ranking:** likelihood, then criticality, then depth, then name. Fully deterministic.
- **Output:** `ReleaseImpact`, which contains:
  - `impacted[]`: level, likelihood, path, edge type, audience, explanation and evidence for each service
  - `upstream[]`: two levels deep
  - `counts`
  - `summary`: e.g. *"If payments-api v4.12.0 fails, 6 services are at risk: 6 directly and 0 indirectly, 3 with high likelihood. Most exposed: checkout-web (All paying customers)."*
  - `view`: the sub-graph to draw

## 3. Architecture

```
GitHub (existing OAuth + client)            lib/graph/
  └─ import also fetches manifest files ──▶ repository_manifests (SQLite)
                                                   │
pull_requests (already imported) ──────────────────┤
                                                   ▼
                       manifests.ts  parse declarations & manifests
                       build.ts      nodes + edges (declared, manifest, external, PR-inferred) → merge
                       impact.ts     analyzeImpact(graph, service, releaseProfile)
                       server.ts     loadGraph(db, user) · profileFromAssessment(db, repo, release)
                       demo.ts       demo catalog (same shape) for the sample releases
                                                   │
          GET /api/dependency-graph ───────────────┤
                                                   ▼
          components/release/ImpactGraph.tsx  (Release Details panel)
```

The graph is computed on read from stored manifests and PRs. It's cheap, deterministic, and always reflects the latest import.

## 4. API

| Method | Endpoint | Returns |
|---|---|---|
| GET | `/api/dependency-graph` | Full graph `{ nodes, edges }` for your connected repositories |
| GET | `/api/dependency-graph?service=payments-api&repositoryId=1&releaseId=12` | Impact analysis using the stored assessment for that release |
| GET | `/api/dependency-graph?service=payments-api&riskLevel=High&api=1&data=1&breaking=1&tag=v4.12.0` | Impact analysis with an explicit release profile |

A `404` means the service isn't a connected repository. The response lists the connected services.

## 5. Release Details panel

- **Graph:** upstream dependencies → the released service → services that break directly → services that break indirectly. Line thickness shows likelihood, dashed lines are inferred from PRs, dashed boxes are external services. Each impacted service is labelled with its level and percentage, in text as well as colour.
- **Click a service** to trace its failure path and see the evidence (file or PR) behind each link.
- **Lists:** a ranked downstream table (level, path, edge type, who's affected) and an upstream table (source, confidence).
- **Data source:** uses your **real graph** when the release's service is a connected, imported repository. Otherwise it uses the labelled **demo service catalog**. A badge shows which.

## 6. Limitations & next steps

| Limitation | Improvement |
|---|---|
| Graph quality depends on declarations. Without `.releasesteward.yml` or a catalog, it relies on manifests and PR mentions | Add `.releasesteward.yml` to each repo (2 minutes each) |
| Runtime calls that aren't declared or in a package (raw HTTP between services) are only found through PR mentions | Optional later: ingest service-mesh or tracing topology |
| Monorepos are treated as one service | Support a `services:` list in `.releasesteward.yml` |
| Impact isn't yet included in the risk score | Feed downstream criticality into blast radius in a future engine version |
