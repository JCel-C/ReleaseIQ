// Demo world for the product video: a fictional bank ("Contoso Bank") with four services,
// 12 weeks of releases and a handful of open pull requests. Everything is generated relative to
// `now`, so the dashboards always show "this week" and "last 12 weeks" correctly.
//
// The data is served by a fake GitHub API (fake-github.mjs) to the real ingestion code, both in
// the seed script and in the running app (for the live-scoring scene). Nothing here is real.

import { createHash } from "node:crypto";

export const ORG = "contoso-bank";
export const OWNER = { id: 7001, login: "release-manager", name: "Alex Rivera" };
export const MEMBERS = [
  { id: 7002, login: "sam-sec", name: "Sam Okafor", roles: ["Security"], admin: false },
  { id: 7003, login: "dana-dba", name: "Dana Kruger", roles: ["Database owner / DBA"], admin: true },
];

const sha = (...parts) => createHash("sha1").update(parts.join("|")).digest("hex");
const DAY = 86400_000;

/** A weekday `daysAgo` days back at `hour`:`minute` UTC (weekends allowed when asked for). */
function at(now, daysAgo, hour = 10, minute = 0) {
  if (daysAgo === 0) return new Date(now.getTime() - 3 * 3600_000).toISOString().replace(/\.\d{3}Z$/, "Z"); // "today", safely in the past
  const d = new Date(now.getTime() - daysAgo * DAY);
  d.setUTCHours(hour, minute, 0, 0);
  return d.toISOString().replace(".000Z", "Z");
}

const manifest = (service, criticality, audience, deps) =>
  [`service: ${service}`, `criticality: ${criticality}`, `audience: ${audience}`, "dependsOn:", ...deps.map((d) => `  - ${d}`)].join("\n") + "\n";

/** Declarative timeline per repository. Days are "days ago"; hours are UTC. */
const REPOS = [
  {
    id: 9101,
    name: "payments-api",
    description: "Payouts, refunds and settlement for Contoso Bank",
    manifest: manifest("payments-api", "critical", "Retail and business customers making payments", ["ledger-core: runtime", "identity-svc: api", "stripe (external): api", "postgres (external): data"]),
    releases: [
      { tag: "v4.8.0", day: 80, hour: 10, notes: "Idempotency keys for the payout API, with tests.", prs: [
        { title: "feat(payments): add idempotency keys to the payout API", labels: ["payments"], author: "maya-dev" },
        { title: "test: payout idempotency contract tests", author: "maya-dev" },
      ] },
      { tag: "v4.9.0", day: 66, hour: 11, notes: "Dependency updates and the payout runbook.", prs: [
        { title: "chore(deps): bump stripe-node to 14.2", labels: ["dependencies"], author: "tom-eng" },
        { title: "docs: payout incident runbook", author: "tom-eng" },
      ] },
      { tag: "v4.10.0", day: 52, hour: 9, notes: "Batch settlement job with retries and a new settlement_batches table.", prs: [
        { title: "feat(settlement): batch settlement job with retries", labels: ["payments"], author: "maya-dev" },
        { title: "feat(db): migration adding the settlement_batches table", labels: ["database"], author: "priya-ops" },
        { title: "feat(data): backfill settlement batches for open payouts", labels: ["data"], author: "priya-ops" },
        { title: "feat(api): settlement status endpoint for partners", labels: ["api"], author: "tom-eng" },
        { title: "feat(auth): service token for the settlement worker", labels: ["security"], author: "priya-ops", fast: true },
      ] },
      { tag: "v4.10.1", day: 50, hour: 14, notes: "Hotfix: stop double-posting settlement batches on retry.", prs: [
        { title: "hotfix: settlement batches double-posted under retry", labels: ["hotfix", "payments"], author: "maya-dev" },
      ] },
      { tag: "v5.0.0", day: 30, hour: 21, weekendShift: true, notes: "Currency rounding change, numeric ledger amounts and step-up authentication for large payouts.", prs: [
        { title: "feat(payments)!: switch payout currency rounding to banker's rounding (BREAKING CHANGE)", labels: ["payments", "breaking-change"], author: "li-wei", fast: true },
        { title: "feat(db): migrate ledger_entries.amount to numeric(20,4)", labels: ["database"], author: "li-wei", fast: true },
        { title: "feat(auth): require step-up authentication for payouts over 10k", labels: ["security"], author: "new-contractor" },
        { title: "feat(api): payout status webhooks for partners", labels: ["api"], author: "tom-eng" },
      ], direct: ["chore: bump version for release"] },
      { tag: "v5.0.1", day: 28, hour: 9, notes: "Revert the currency rounding change after the payout incident.", prs: [
        { title: "Revert payout currency rounding change (reverts #8)", labels: ["revert", "payments"], author: "maya-dev" },
      ] },
      { tag: "v5.1.0", day: 9, hour: 10, notes: "Refunds endpoint v2 behind a feature flag, with contract tests.", prs: [
        { title: "feat(api): refunds endpoint v2 behind a feature flag", labels: ["api", "feature-flag"], author: "tom-eng" },
        { title: "test: refunds v2 contract tests", author: "tom-eng" },
      ] },
    ],
    open: [
      { number: 87, title: "feat(settlement)!: replace ledger postings with a batched settlement API", labels: ["payments", "breaking-change", "database", "api"], author: "jo-contractor", day: 1,
        body: "Replaces per-transaction ledger postings with batched settlement. BREAKING CHANGE: the partner /postings API is removed. Includes a migration that drops the legacy_postings table and backfills settlement batches.",
        commits: [
          "feat(settlement)!: batched settlement API replaces partner /postings endpoint (BREAKING CHANGE)",
          "feat(payments): settlement batch builder for payouts and refunds",
          "feat(payments): reconcile batched postings against the ledger",
          "feat(db): migration creating the settlement_postings table",
          "feat(db): migration dropping the legacy_postings table",
          "feat(data): backfill settlement batches from historical postings",
          "feat(api)!: remove /v1/postings from the partner API (BREAKING CHANGE)",
          "feat(auth): new oauth scope settlements:write for partners",
          "refactor(payments): move currency conversion into the settlement module",
          "fix(payments): rounding of batched refunds",
          "chore: update settlement config for all environments",
        ] },
      { number: 88, title: "fix(api): validate currency codes on refunds", labels: ["api"], author: "tom-eng", day: 0,
        body: "Rejects refunds with an unknown ISO 4217 currency code. Adds contract tests.",
        commits: ["fix(api): validate ISO 4217 currency codes on refunds", "test: refund currency validation tests"] },
    ],
  },
  {
    id: 9102,
    name: "identity-svc",
    description: "Sign-in, sessions and step-up authentication",
    manifest: manifest("identity-svc", "critical", "Every signed-in customer and colleague", ["postgres (external): data"]),
    releases: [
      { tag: "v2.3.0", day: 75, hour: 10, notes: "Passkey sign-in (WebAuthn) with tests.", prs: [
        { title: "feat(auth): passkey sign-in with WebAuthn", labels: ["security"], author: "sam-sec" },
        { title: "test: passkey sign-in tests", author: "sam-sec" },
      ] },
      { tag: "v2.4.0", day: 45, hour: 11, notes: "Dependency updates.", prs: [
        { title: "chore(deps): bump jose to 5.9", labels: ["dependencies"], author: "tom-eng" },
      ] },
      { tag: "v2.5.0", day: 17, hour: 9, notes: "Session revocation API, device trust and a new sessions index.", prs: [
        { title: "feat(auth): session revocation API", labels: ["security", "api"], author: "priya-ops" },
        { title: "feat(auth): device trust for step-up authentication", labels: ["security"], author: "priya-ops" },
        { title: "feat(db): migration adding an index on sessions(user_id)", labels: ["database"], author: "priya-ops" },
        { title: "feat(data): drop the legacy remember_me table", labels: ["database"], author: "priya-ops", fast: true },
        { title: "test: session revocation tests", author: "priya-ops" },
      ] },
    ],
    open: [
      { number: 41, title: "feat(auth): rotate session signing keys and add a key_version column", labels: ["security", "database"], author: "priya-ops", day: 1,
        body: "Rotates the session signing keys every 30 days. Adds a migration with a key_version column on sessions. Old keys stay valid for 24 hours.",
        commits: [
          "feat(auth): rotate session signing keys every 30 days",
          "feat(auth): accept tokens signed with the previous key for 24 hours",
          "feat(db): migration adding key_version to sessions",
          "feat(auth): key_version claim in session tokens",
          "feat(api): expose /v1/sessions/keys for partner token validation",
          "chore(config): key rotation schedule per environment",
          "docs: key rotation runbook for on-call",
          "feat(auth): revoke sessions signed with retired keys",
          "feat(payments): payouts re-check key_version on step-up",
          "fix(auth): tolerate clock skew during key rotation",
          "test: key rotation and grace-period tests",
        ] },
    ],
  },
  {
    id: 9103,
    name: "ledger-core",
    description: "Double-entry ledger and reconciliation",
    manifest: manifest("ledger-core", "critical", "Finance operations and every payment", ["postgres (external): data"]),
    releases: [
      { tag: "v1.14.0", day: 70, hour: 10, notes: "Faster ledger snapshot reads.", prs: [
        { title: "perf: faster ledger snapshot reads", author: "dana-dba" },
      ] },
      { tag: "v1.15.0", day: 38, hour: 10, notes: "Nightly reconciliation export for finance.", prs: [
        { title: "feat(data): nightly reconciliation export job", labels: ["data"], author: "dana-dba" },
        { title: "test: reconciliation export tests", author: "dana-dba" },
      ] },
      { tag: "v2.0.0", day: 4, hour: 10, notes: "Partition ledger_entries by month. BREAKING CHANGE: the unpartitioned ledger_entries_v1 view is removed.", prs: [
        { title: "feat(db)!: partition ledger_entries by month (BREAKING CHANGE)", labels: ["database", "breaking-change"], author: "dana-dba" },
        { title: "feat(data): backfill partitions for historical ledger entries", labels: ["data"], author: "dana-dba" },
        { title: "feat(payments): settlement reads from monthly partitions", labels: ["payments"], author: "maya-dev" },
        { title: "feat(db): drop the ledger_entries_v1 view", labels: ["database"], author: "dana-dba" },
      ] },
    ],
    open: [
      { number: 212, title: "chore(deps): bump the pg driver to 8.13", labels: ["dependencies"], author: "tom-eng", day: 2,
        body: "Routine driver update. No API changes.", commits: ["chore(deps): bump pg to 8.13"] },
    ],
  },
  {
    id: 9104,
    name: "checkout-web",
    description: "Customer checkout web app",
    manifest: manifest("checkout-web", "high", "Customers paying online", ["payments-api: api", "identity-svc: api"]),
    releases: [
      { tag: "v3.20.0", day: 78, hour: 10, notes: "Saved cards.", prs: [
        { title: "feat(ui): saved cards on the checkout page", author: "li-wei" },
        { title: "test: saved cards UI tests", author: "li-wei" },
      ] },
      { tag: "v3.21.0", day: 60, hour: 10, notes: "Spinner fix for slow 3-D Secure.", prs: [
        { title: "fix(ui): spinner stuck on slow 3-D Secure challenges", author: "li-wei" },
      ] },
      { tag: "v3.22.0", day: 24, hour: 11, notes: "Apple Pay.", prs: [
        { title: "feat(checkout): Apple Pay", labels: ["payments"], author: "li-wei" },
        { title: "test: Apple Pay checkout tests", author: "li-wei" },
      ] },
      { tag: "v3.23.0", day: 0, hour: 10, notes: "Copy updates on the checkout page.", prs: [
        { title: "chore: checkout copy updates", author: "li-wei" },
      ] },
    ],
    open: [
      { number: 133, title: "feat(checkout): new payment method selector behind a feature flag", labels: ["feature-flag"], author: "li-wei", day: 0,
        body: "New payment method selector, off by default behind the checkout.method-selector flag.", commits: ["feat(checkout): payment method selector behind a feature flag", "test: method selector tests"] },
    ],
  },
];

/** The extra push used by the live-scoring scene: PR checkout-web#133 starts storing card tokens. */
export const LIVE_UPDATE = {
  repo: "checkout-web",
  number: 133,
  title: "feat(checkout): new payment method selector + store card tokens",
  labels: ["feature-flag", "payments"],
  body: "New payment method selector behind the checkout.method-selector flag. Now also stores card tokens in a new card_tokens table (migration).",
  commits: [
    "feat(checkout): store card tokens in a new card_tokens table (migration)",
    "feat(security): encrypt stored card tokens with the payments KMS key",
    "feat(payments): charge saved card tokens through payments-api",
  ],
};

function commitObj(fullName, message, date, login) {
  const s = sha(fullName, message, date);
  return { sha: s, html_url: `https://github.com/${fullName}/commit/${s}`, commit: { message, author: { name: login, email: `${login}@users.noreply.github.com`, date }, committer: { date } }, author: { login }, parents: [{ sha: sha("parent", s) }] };
}

/** Build the fake GitHub state: per repository, its pulls, default-branch commits, releases, PR commits and files. */
export function buildWorld(now = new Date()) {
  const repos = {};
  for (const r of REPOS) {
    const fullName = `${ORG}/${r.name}`;
    const pulls = [];
    const commits = [];
    const releases = [];
    const prCommits = {};
    let n = 1;
    r.releases.forEach((rel, ri) => {
      // A Saturday-night release for the incident story
      let day = rel.day;
      if (rel.weekendShift) {
        const d = new Date(now.getTime() - day * DAY);
        day += (d.getUTCDay() + 1) % 7; // move back to the previous Saturday
      }
      const publishedAt = at(now, day, rel.hour);
      const prevDay = ri ? r.releases[ri - 1].day : day + 10;
      rel.prs.forEach((p, pi) => {
        const number = n++;
        const mergedDaysAgo = Math.max(day + 0.2, day + ((prevDay - day) * (pi + 1)) / (rel.prs.length + 1));
        const mergedAt = new Date(now.getTime() - mergedDaysAgo * DAY);
        mergedAt.setUTCHours(9 + ((number * 3) % 7), (number * 13) % 60, 0, 0);
        const merged = mergedAt.toISOString().replace(".000Z", "Z");
        const created = new Date(mergedAt.getTime() - (p.fast ? 0.4 : 26) * 3600_000).toISOString().replace(".000Z", "Z");
        const mergeCommit = commitObj(fullName, `${p.title} (#${number})`, merged, p.author);
        commits.push(mergeCommit);
        pulls.push({
          id: r.id * 1000 + number, number, title: p.title,
          body: p.body ?? `${p.title.replace(/^\w+(\(.+?\))?!?: /, "")}. Reviewed and tested.`,
          state: "closed", draft: false, user: { login: p.author }, head: { ref: `feat/${number}`, sha: sha("head", fullName, number) }, base: { ref: "main" },
          merge_commit_sha: mergeCommit.sha, labels: (p.labels ?? []).map((name) => ({ name })), html_url: `https://github.com/${fullName}/pull/${number}`,
          created_at: created, updated_at: merged, closed_at: merged, merged_at: merged,
        });
      });
      for (const m of rel.direct ?? []) commits.push(commitObj(fullName, m, at(now, day, rel.hour - 1), "release-manager"));
      releases.push({
        id: r.id * 100 + ri + 1, tag_name: rel.tag, name: rel.tag, body: rel.notes, draft: false, prerelease: false, target_commitish: "main",
        author: { login: OWNER.login }, html_url: `https://github.com/${fullName}/releases/tag/${rel.tag}`, created_at: publishedAt, published_at: publishedAt,
      });
    });
    for (const o of r.open) {
      const created = at(now, o.day + 1, 9, 30);
      const updated = new Date(Math.min(now.getTime() - 20 * 60_000, new Date(at(now, o.day, 11)).getTime())).toISOString().replace(/\.\d{3}Z$/, "Z");
      prCommits[o.number] = o.commits.map((m, i) => commitObj(fullName, m, new Date(new Date(created).getTime() + (i + 1) * 3600_000).toISOString().replace(".000Z", "Z"), o.author));
      pulls.push({
        id: r.id * 1000 + o.number, number: o.number, title: o.title, body: o.body, state: "open", draft: false, user: { login: o.author },
        head: { ref: `feat/${o.number}`, sha: sha("head", fullName, o.number, o.commits.length) }, base: { ref: "main" }, merge_commit_sha: null,
        labels: o.labels.map((name) => ({ name })), html_url: `https://github.com/${fullName}/pull/${o.number}`,
        created_at: created, updated_at: updated, closed_at: null, merged_at: null,
      });
    }
    commits.sort((a, b) => b.commit.committer.date.localeCompare(a.commit.committer.date));
    releases.sort((a, b) => b.published_at.localeCompare(a.published_at));
    pulls.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    const content = Buffer.from(r.manifest).toString("base64");
    repos[fullName] = {
      repo: { id: r.id, name: r.name, full_name: fullName, owner: { login: ORG }, description: r.description, private: true, default_branch: "main", language: "TypeScript", html_url: `https://github.com/${fullName}`, pushed_at: at(now, 0, 8), updated_at: at(now, 0, 8), stargazers_count: 0, archived: false },
      pulls, commits, releases, prCommits,
      files: { ".releaseiq.yml": { type: "file", sha: sha("manifest", fullName), size: r.manifest.length, encoding: "base64", content } },
      hooks: [],
    };
  }
  return { generatedAt: now.toISOString(), user: { id: 50000 + OWNER.id, login: OWNER.login, name: OWNER.name, email: null, avatar_url: "" }, repos };
}

/** Apply the live-scoring push to a world state (mutates and returns it). */
export function applyLiveUpdate(state, now = new Date()) {
  const r = state.repos[`${ORG}/${LIVE_UPDATE.repo}`];
  const pr = r.pulls.find((p) => p.number === LIVE_UPDATE.number);
  const iso = now.toISOString().replace(/\.\d{3}Z$/, "Z");
  pr.title = LIVE_UPDATE.title;
  pr.body = LIVE_UPDATE.body;
  pr.labels = LIVE_UPDATE.labels.map((name) => ({ name }));
  pr.updated_at = iso;
  pr.head.sha = sha("head", r.repo.full_name, pr.number, "live");
  for (const m of LIVE_UPDATE.commits) r.prCommits[pr.number].push(commitObj(r.repo.full_name, m, iso, pr.user.login));
  return { state, pr };
}
