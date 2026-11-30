/**
 * Demo seed: builds a fresh SQLite database for the product video by running ReleaseIQ's real
 * ingestion (import → assessment → release memory → PR scoring → approvals) against a fake
 * GitHub API (scripts/demo/fake-github.mjs). No network, no real accounts.
 *
 *   npx tsx scripts/demo/seed.mts [--out demo-out]
 *
 * Writes <out>/data/releaseiq-demo.db, <out>/data/github-state.json (the fake GitHub, reused by
 * the running app) and <out>/data/sessions.json (riq_session cookies for the recording).
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { buildWorld, MEMBERS, OWNER } from "./world.mjs";
import { makeFakeFetch } from "./fake-github.mjs";

const out = resolve(process.argv.includes("--out") ? process.argv[process.argv.indexOf("--out") + 1] : "demo-out");
const dataDir = join(out, "data");
mkdirSync(dataDir, { recursive: true });
const dbPath = join(dataDir, "releaseiq-demo.db");
for (const f of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`]) rmSync(f, { force: true });

// Must match what record.mjs gives the app (tokens are encrypted with it). Demo-only value.
export const DEMO_SESSION_SECRET = process.env.SESSION_SECRET || "releaseiq-demo-session-secret-not-for-production-use";
process.env.DATABASE_PATH = dbPath;
process.env.SESSION_SECRET = DEMO_SESSION_SECRET;
process.env.RELEASEIQ_DISABLE_SCHEDULER = "true";

const now = new Date();
const world = buildWorld(now);
writeFileSync(join(dataDir, "github-state.json"), JSON.stringify(world, null, 2));
globalThis.fetch = makeFakeFetch(() => world, globalThis.fetch);

const { getDb } = await import("../../lib/db");
const q = await import("../../lib/db/queries");
const { encrypt } = await import("../../lib/server/crypto");
const { GitHubClient } = await import("../../lib/server/github");
const { importRepository } = await import("../../lib/server/importer");
const { refreshPrCandidates } = await import("../../lib/live/sync");
const { setOutcome, createIncident } = await import("../../lib/memory/store");
const { addMember } = await import("../../lib/team");
const { syncApprovals, decideApproval, governanceSummary, getPolicySettings, governanceFor, listSubjects } = await import("../../lib/governance/store");
const { audit } = await import("../../lib/governance/audit");

const db = getDb();
const log = (m: string) => console.log(`[seed] ${m}`);

// ------------------------------------------------------------------ people
const owner = q.upsertUser(db, { id: 50000 + OWNER.id, login: OWNER.login, name: OWNER.name, email: null, avatar_url: "" });
q.saveGithubToken(db, owner.id, encrypt("demo-token-not-real"), "bearer", "repo,read:user");
const people: Record<string, number> = { [OWNER.login]: owner.id };
for (const m of MEMBERS) people[m.login] = q.upsertUser(db, { id: 50000 + m.id, login: m.login, name: m.name, email: null, avatar_url: "" }).id;
audit(db, { userId: owner.id, actor: OWNER.login, action: "auth.signin", summary: `${OWNER.login} signed in with GitHub`, at: new Date(now.getTime() - 86400_000 * 84).toISOString() });

// ------------------------------------------------------------------ repositories (real importer, fake GitHub)
const gh = new GitHubClient("demo-token-not-real");
for (const fullName of Object.keys(world.repos)) {
  const repo = q.connectRepository(db, owner.id, await gh.repo(fullName));
  audit(db, { userId: owner.id, actor: OWNER.login, action: "repository.connected", repositoryId: repo.id, subject: fullName, summary: `Connected ${fullName}` });
  const r = await importRepository(db, gh, repo, { pulls: true, commits: true, releases: true, manifests: true });
  if (r.status !== "succeeded") throw new Error(`Import of ${fullName} failed: ${r.error}`);
  audit(db, { userId: owner.id, actor: OWNER.login, action: "sync.import", repositoryId: repo.id, subject: fullName, summary: `Imported ${r.pulls} PRs, ${r.commits} commits, ${r.releases} releases (${r.assessments?.assessed ?? 0} assessed)` });
  const live = await refreshPrCandidates(db, gh, { ...repo, user_id: owner.id }, new Set());
  log(`${fullName}: ${r.releases} releases, ${r.pulls} PRs, ${r.commits} commits, ${live.assessed} open PRs scored`);
}

// ------------------------------------------------------------------ outcomes and an incident
const rel = (repo: string, tag: string) =>
  (db.prepare(`SELECT r.id FROM releases r JOIN repositories p ON p.id = r.repository_id WHERE p.name = ? AND r.tag_name = ?`).get(repo, tag) as { id: number }).id;
const rolledBack = rel("payments-api", "v5.0.0");
setOutcome(db, rolledBack, { status: "rolled_back", notes: "Payout amounts off by up to 1 cent after the rounding change; rolled back to v4.10.1 within 2 hours, then reverted in v5.0.1.", userId: owner.id });
const v5 = db.prepare(`SELECT published_at FROM releases WHERE id = ?`).get(rolledBack) as { published_at: string };
const start = new Date(new Date(v5.published_at).getTime() + 3 * 3600_000);
createIncident(
  db,
  owner.id,
  { externalRef: "INC-2041", title: "Payout amounts rounded incorrectly for business customers", severity: "SEV1", startedAt: start.toISOString(), resolvedAt: new Date(start.getTime() + 118 * 60_000).toISOString(), customerImpactMinutes: 118, summary: "Banker's rounding applied to payouts that partners expected rounded half-up. Rolled back; fixed forward with a currency-aware rounding policy." },
  [{ releaseId: rolledBack, relation: "caused" }],
);
setOutcome(db, rel("checkout-web", "v3.22.0"), { status: "success", notes: "Apple Pay live for 100% of customers.", userId: owner.id });
log("outcomes: payments-api v5.0.0 rolled back (INC-2041, SEV1); hotfix and successes inferred from history");

// ------------------------------------------------------------------ team
for (const m of MEMBERS) addMember(db, owner.id, OWNER.login, { login: m.login, roles: m.roles, admin: m.admin });
log(`team: ${MEMBERS.map((m) => `${m.login} (${m.roles.join(", ")}${m.admin ? ", admin" : ""})`).join("; ")}`);

// ------------------------------------------------------------------ approvals with history
syncApprovals(db, owner.id);
type Row = { id: number; role: string; subject_label: string; full_name: string; status: string };
const pending = () =>
  db.prepare(`SELECT a.id, a.role, a.subject_label, r.full_name, a.status FROM approvals a JOIN repositories r ON r.id = a.repository_id WHERE a.user_id = ? AND a.status = 'pending' ORDER BY a.id`).all(owner.id) as unknown as Row[];
const decide = (repo: string, label: string, role: string, actor: string, decision: "approved" | "rejected", comment: string | null) => {
  const row = pending().find((p) => p.full_name.endsWith(`/${repo}`) && p.subject_label === label && p.role === role);
  if (!row) return log(`(no pending ${role} request on ${repo} ${label})`);
  const roles = actor === OWNER.login ? undefined : MEMBERS.find((m) => m.login === actor)!.roles;
  decideApproval(db, owner.id, actor, row.id, decision, comment, { roles });
};
// Shipped refunds v2: fully approved
for (const p of pending().filter((x) => x.full_name.endsWith("/payments-api") && x.subject_label === "v5.1.0")) {
  if (p.role === "Security") decide("payments-api", "v5.1.0", p.role, "sam-sec", "approved", "Refunds v2 reviewed; no auth changes.");
  else decide("payments-api", "v5.1.0", p.role, OWNER.login, "approved", p.role === "Change Advisory Board" ? "Approved at Tuesday CAB." : null);
}
decide("identity-svc", "v2.5.0", "Security", "sam-sec", "approved", "Revocation flow pen-tested.");
decide("identity-svc", "v2.5.0", "Database owner / DBA", "dana-dba", "approved", "Index built concurrently in staging.");
decide("ledger-core", "v2.0.0", "Database owner / DBA", "dana-dba", "approved", "Partitioning rehearsed on a production snapshot.");
decide("ledger-core", "PR #212", "Engineering lead", OWNER.login, "approved", null);
decide("payments-api", "PR #87", "Security", "sam-sec", "rejected", "Removing /postings breaks partner integrations. Needs a deprecation window first.");
log(`approvals: ${pending().length} still pending`);

// ------------------------------------------------------------------ sessions for the recording
const sessions: Record<string, string> = {};
for (const login of [OWNER.login, ...MEMBERS.map((m) => m.login)]) {
  const id = `demo-session-${login}`;
  q.createSession(db, id, people[login], new Date(now.getTime() + 7 * 86400_000));
  sessions[login] = id;
}
writeFileSync(join(dataDir, "sessions.json"), JSON.stringify(sessions, null, 2));

// ------------------------------------------------------------------ summary
const settings = getPolicySettings(db, owner.id);
const subjects = listSubjects(db, owner.id, { includeClosed: true });
console.log("\n  change                         risk  level     decision                 gate");
for (const s of subjects.sort((a, b) => a.repository.localeCompare(b.repository) || a.at.localeCompare(b.at))) {
  const g = s.open ? governanceFor(db, owner.id, s, settings).gate.status : "";
  console.log(`  ${`${s.service} ${s.label}`.padEnd(30)} ${String(s.assessment.risk.score).padStart(4)}  ${s.assessment.risk.level.padEnd(8)}  ${s.assessment.recommendation.decision.padEnd(23)}  ${g}`);
}
const sum = governanceSummary(db, owner.id);
log(`gates: ${JSON.stringify(sum.gates)}, pending approvals: ${sum.pendingApprovals}`);

// Facts for the narration and captions (so every number spoken matches the screen)
const changes: Record<string, unknown> = {};
for (const s of subjects) {
  const g = governanceFor(db, owner.id, s, settings);
  changes[`${s.service} ${s.label}`] = {
    href: s.href,
    risk: s.assessment.risk.score,
    level: s.assessment.risk.level,
    decision: s.assessment.recommendation.decision,
    confidence: s.assessment.confidence.score,
    gate: s.open ? g.gate.status : null,
    blockedBy: g.gate.results.filter((r) => r.outcome === "blocked").map((r) => r.name),
    drivers: s.assessment.narrative.riskContributors.slice(0, 3).map((c) => ({ factor: c.factor, points: c.points })),
    approvals: g.current,
    roles: s.assessment.narrative.deploymentStrategy.approvals.map((a) => a.role),
  };
}
const counts = (db.prepare(`SELECT (SELECT COUNT(*) FROM releases) AS releases, (SELECT COUNT(*) FROM pr_assessments WHERE state = 'open') AS openPrs, (SELECT COUNT(*) FROM repositories) AS repos`).get() as Record<string, number>);
writeFileSync(join(dataDir, "facts.json"), JSON.stringify({ generatedAt: now.toISOString(), owner: OWNER, members: MEMBERS, gates: sum.gates, pendingApprovals: sum.pendingApprovals, counts, changes }, null, 2));
log(`database: ${dbPath}`);
