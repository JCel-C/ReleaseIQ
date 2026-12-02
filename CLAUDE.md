# ReleaseIQ: notes for Claude Code

ReleaseIQ is AI-powered release governance for regulated teams (banking, FinTech, insurance): "Know the risk before you release". It scores every pull request and release, checks them against policies, collects approvals, and produces audit-ready documents.

## Stack
- Next.js 15 (App Router, `output: "standalone"`), React 19, TypeScript strict, Tailwind v4 (`@theme` tokens in `app/globals.css`: azure, navy, iq teal)
- SQLite through Node's built-in `node:sqlite` (**Node ≥ 22.13 required**). Schema: `db/schema.sql`, applied on connect (`CREATE TABLE IF NOT EXISTS`, so add tables rather than altering columns)
- No ORM, no UI kit, no chart library: components in `components/`, charts hand-rolled in `components/charts/`

## Commands
| Task | Command |
|---|---|
| Install | `npm ci` |
| Dev server | `npm run dev` (http://localhost:3000; needs `.env.local`, see `.env.example`) |
| Type-check | `npm run typecheck` |
| Tests | `npm test` (node:test via tsx, `tests/*.test.mts`, in-memory SQLite, no network) |
| Production build | `npm run build` |
| Desktop deployment | `powershell -ExecutionPolicy Bypass -File .\deploy\start.ps1` (Docker + Cloudflare tunnel; `-Check`, `-Status`, `-Logs`, `-Stop`) |

Before any commit: `npm run typecheck && npm test && npm run build` must all pass. CI (`.github/workflows/ci.yml`) runs the same.

## Architecture (where things live)
- `lib/engine/`: Release Intelligence Engine. **Deterministic and pure**: `assessRelease(ctx)` → `Assessment` with an explanation for every point; `inputHash` = sha256 of the inputs. Bump `ENGINE_VERSION` in `types.ts` when scoring changes. `narrative.ts` = Risk Explanation v2. `pr.ts` = PR mode (used by the GitHub Action).
- `lib/delivery/`: five documents from one assessment (PR comment, email/.eml, executive brief, CAB packet, evidence-pack ZIP with SHA-256 manifest). Renderers are pure functions of `DeliveryContext`.
- `lib/governance/`: policies (`policies.ts`, pure), approvals and gate state (`store.ts`), hash-chained audit log (`audit.ts`). Approvals are tied to an assessment's `inputHash`.
- `lib/live/`: real time. GitHub webhooks (`webhooks.ts`), incremental sync + open-PR scoring (`sync.ts`), background scheduler (`scheduler.ts`, started from `instrumentation.ts`), in-process event bus → SSE at `/api/live` (`bus.ts`), read models for the screens (`views.ts`), public-URL discovery from the Cloudflare tunnel (`publicUrl.ts`).
- `lib/notifications.ts`: the bell's feed, derived (not stored) from pending approvals, blocked gates, failed syncs, new assessments and the audit log; only the read point is stored (`notification_reads`). `lib/services.ts`: the Services inventory (one row per connected repository, dependencies from `lib/graph`). Help & FAQ content: `components/help/faq.ts` (keep it in line with the docs).
- `lib/team.ts`: teams. The person who connected the repositories owns the workspace (data stays under their user id); members are added by GitHub username and resolved on every request by `resolveViewer`. `withUser` hands routes a `Viewer`: `user.id` = workspace to scope queries to, `user.login` = the person acting (audit), `user.personId` = their own id (read state), `user.roles` / `user.admin`. Use `withAdmin` for repositories, policies and team changes; pass `{ roles: user.roles }` to `decideApproval`.
- `lib/auth/`: login. `totp.ts` (pure RFC 6238), `sessions.ts` (session rules: browser-session cookie, 30 min idle via `session_state.last_seen_at`, 12 h max; MFA for everyone: Microsoft `amr` containing `mfa` counts, otherwise an authenticator code or one-time recovery code; 5 wrong codes end the attempt; `resetMfa`). `lib/server/session.ts`: `startSession(userId, { method, providerMfa, next })`, `loginState()`, `currentUser({ touch })`. Pending (MFA not done) sessions are not users; `app/(app)/layout.tsx` sends them to `/signin/mfa` and ended sessions to `/api/auth/expired`. Background polling uses `withUser(…, { background: true })` / `currentViewer({ touch: false })` so it doesn't keep sessions alive. Tests: `tests/auth.test.mts`. See `docs/LOGIN.md`.
- `lib/org.ts`: organisations (hosted, multi-organisation). One organisation per workspace (`organizations.owner_user_id`), so existing per-workspace scoping is the isolation. Plans (trial 14 days / team / business / enterprise) with repository and people limits (`assertCanAddRepositories`, `memberLimit` in `lib/team.ts`); read-only when the trial ends or the organisation is suspended (`withUser` returns 402 for changes, `runSync` skips). Self-service sign-up: `/signup` → GitHub → `/onboarding` (`createOrg`); `ensureOrg` covers older workspaces. Platform console `/platform` for `PLATFORM_ADMINS` (`lib/server/platform.ts`). Pages: app screens in `app/(app)/` (with the shell), public pages in `app/(public)/` (`/` welcome page for everyone: **Please log in**, or **Continue to your dashboard** when logged in on this browser; `/signup`, `/onboarding`, `/signin`). The dashboard is `/dashboard` (visitors are sent to the demo dashboard, `/demo`); breadcrumbs and the logo link to `/dashboard`. Demo people in `lib/data.ts` are role labels, never names. See `docs/ORGANISATIONS.md`.
- `lib/entra/`: Microsoft Entra ID per workspace (`entra_settings`: tenant, app registration, encrypted client secret, sender mailbox). `graph.ts` (no SDK: app-only token, user lookup, sendMail, code redemption), `welcome.ts` (pure welcome email), `store.ts` (`addEntraMember` = directory check → `team_members` + `member_entra` → welcome email; `verifyMember`; `begin/completeMicrosoftSignIn`, which only signs someone in when the id_token's tenant + object id match the confirmed member). Microsoft sign-ins are `users` rows with a negative `github_id` plus `entra_users`; `resolveViewer` gives them only the workspace that confirmed them. Routes: `/api/team/entra`, `/api/auth/microsoft/{start,callback}`, page `/signin`. Tests fake both APIs (`tests/entra.test.mts`). See `docs/ENTRA.md`.
- `lib/methodology.ts` (pure): delivery methodologies (Scrum, Kanban, TDD, BDD, DevOps, trunk-based, Waterfall, SAFe), their practice checks over `SignalSnapshot` and policy presets; conformance is shown next to the risk score and never changes it. `lib/downtime.ts` (pure): cost of failure for a blast radius. `lib/workspace.ts`: currency, defaults, methodology per repository (setting → `.releaseiq.yml` `methodology:` → workspace default) and cost per service. `lib/live/insights.ts` / `lib/demoInsights.ts`: both for one change (live / demo). See `docs/METHODOLOGY.md`.
- `lib/workitems/`: Jira and Azure DevOps. `refs.ts` (pure) finds keys (`PAY-123`, `AB#123`, item URLs) in PR titles/bodies/branches and commits; `connectors.ts` stores connectors (token encrypted with SESSION_SECRET, never returned), tests them and caches work items with their parent chain (refreshed after each sync, never failing it); `links.ts` builds a change's linked work and traceability (feeds the `work-items-linked` policy and the methodology `traced` practice). Tests fake both APIs (`tests/workitems.test.mts`).
- `lib/pipelines/`: CI/CD runs matched to a change's commits. `types.ts` (pure: status/environment normalisation, `summarize`), `sigv4.ts` (hand-rolled AWS SigV4, no SDK), `providers.ts` (GitHub Actions + deployments, AWS CodePipeline/CodeBuild/CodeDeploy, Azure Pipelines, Jenkins, GitLab CI; bounded calls, stage detail only for matched runs), `store.ts` (connectors with encrypted secrets, `refreshPipelines` after each sync, never failing it; `changePipelines` reads the cache; feeds the `pipeline-passed` policy and the methodology `pipeline` practice), `demo.ts`. Tests fake every API (`tests/pipelines.test.mts`). See `docs/PIPELINES.md`.
- `lib/graph/`: dependency graph. `lib/memory/`: release memory and similar releases.
- `lib/server/`: config, crypto (tokens encrypted with SESSION_SECRET), session cookies, GitHub client, importer.
- `app/(app)/` and `app/(public)/`: pages (`/dashboard`, `/releases`, `/releases/[id]`, `/analytics`, `/analysis`, `/policies`, `/approvals`, `/audit`, `/connect`, `/services`, `/help`, `/team`, `/methodologies`, `/connectors`, `/organisation`, `/platform`, `/demo`; public `/` (welcome), `/signup`, `/onboarding`, `/signin` (login, also `/login`), `/signin/mfa`) and API routes under `app/api/`.
- Repository picker (top bar, `components/shell/RepoPicker.tsx`): the `riq_repos` cookie (`lib/live/repoScope.ts`, `/api/repo-scope`) narrows the screens. `liveContext()` returns `scope` (`number[] | null`, null = all); pass it to `releaseItems`/`prItems`/`overview`/`analytics`/`analysisFor`/`listSubjects({ repos })`/`governanceSummary`/`serviceInventory`/`listAudit({ repositoryIds })` on any new screen.
- Live screens (`components/live/`, `components/governance/`) show real data for a signed-in user with a connected repo; otherwise the demo views in `components/views/` render `lib/data.ts` (Contoso Bank sample data) under a "Demo data" banner.
- Release Details slugs: `live-<releaseId>` (release), `pr-<repositoryId>-<number>` (open PR); anything else is a demo release.

## Conventions
- Keep the engine, delivery renderers and policy evaluation **pure and deterministic**: no `Date.now()`, network or DB inside them. Pass time in.
- Every user or system action that matters goes through `audit()` (`lib/governance/audit.ts`). Never update or delete `audit_events` rows.
- Publish a bus event (`lib/live/bus.ts`) after anything the screens should reflect; the browser refreshes on `release.assessed`, `pr.assessed`, `pr.closed`, `sync.completed`, `governance.changed`.
- API routes: `withUser(...)` from `lib/server/http.ts`; scope every query to `user.id`.
- Tests use a fake `fetch` for GitHub (see `tests/live.test.mts`). Add a test with every behaviour change.
- UI copy: plain English, sentence case, no jargon. Design follows the Azure Portal / Stripe dashboard look already in `components/ui/primitives.tsx`.
- Motion (`app/globals.css`, `components/motion/`): pages ease in (`template.tsx`), `Card` and `Button` respond to hover/press, `.riq-lift` for blocks people can act on, `.riq-stagger` for groups, `<Reveal>` on scroll, `<CountUp>` for headline figures, `.riq-draw` / `.riq-grow` / `.riq-sweep` for charts. Keep it subtle; everything is disabled under `prefers-reduced-motion`.

## Environment (`.env.local`)
`GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` (GitHub OAuth App), `SESSION_SECRET`, `WEBHOOK_SECRET`, optional `PUBLIC_URL`, `TUNNEL_TOKEN`, `SYNC_INTERVAL_SECONDS`, `PLATFORM_ADMINS`. `deploy/start.ps1` generates the secrets. Never commit `.env.local`.

## Docs
`docs/DEPLOY.md` (deployment, E2E test plan, demo runbook), `docs/ENGINE.md`, `docs/DELIVERY.md`, `docs/GRAPH.md`, `docs/MEMORY.md`, `docs/METHODOLOGY.md`, `docs/WORK_ITEMS.md`, `docs/PIPELINES.md`, `docs/ENTRA.md`, `docs/ORGANISATIONS.md`, `docs/LOGIN.md`, `docs/GITHUB_INTEGRATION.md`, `ARCHITECTURE.md`.
