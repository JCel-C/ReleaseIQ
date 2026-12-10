import { evaluatePolicies } from "./risk";
import type { Approval, ChangeItem, Person, Release, ReleaseSignals, ReleaseStatus, TimelineEvent } from "./types";

// ---------------------------------------------------------------------------
// Mock data layer. Replace with real adapters (GitHub, CI, Jira, PagerDuty) in
// lib/integrations/* later. Everything else in the app reads through here.
// ---------------------------------------------------------------------------

// Demo people are role labels, not names, so nobody mistakes the sample data for real people.
const p = (name: string, role: string, initials: string): Person => ({ name, role, initials });

export const people = {
  paymentsEngineer: p("Payments Engineer", "Staff engineer, Payments", "PE"),
  paymentsManager: p("Payments Manager", "Engineering manager, Payments", "PM"),
  securityLead: p("Security Lead", "Security team", "SL"),
  sreLead: p("SRE Lead", "Site reliability team", "SR"),
  identityEngineer: p("Identity Engineer", "Senior engineer, Identity", "IE"),
  frontendLead: p("Frontend Lead", "Web team", "FL"),
  releaseManager: p("Release Manager", "Release management", "RM"),
  dataEngineer: p("Data Engineer", "Data team", "DE"),
  platformEngineer: p("Platform Engineer", "Platform team", "PL"),
};

const sig = (o: Partial<ReleaseSignals>): ReleaseSignals => ({
  commits: 12,
  pullRequests: 4,
  filesChanged: 18,
  linesChanged: 600,
  testCoverage: 84,
  coverageDelta: 0,
  failingTests: 0,
  flakyTests: 0,
  criticalVulns: 0,
  highVulns: 0,
  dbMigrations: 0,
  configChanges: 0,
  dependentServices: 2,
  infraChanges: false,
  featureFlagged: 40,
  authorFamiliarity: 78,
  incidentsLast30d: 0,
  deployWindowConflict: false,
  ...o,
});

function approvalsFor(status: ReleaseStatus, owner: Person): Approval[] {
  const done = status === "Approved" || status === "Deployed" || status === "Rolled back";
  const rejected = status === "Blocked";
  return [
    { approver: people.paymentsManager, team: "Engineering", status: done || status === "In review" ? "approved" : "pending", at: done ? "Nov 27, 14:10" : undefined, comment: done ? "Scope matches the plan." : undefined },
    { approver: people.securityLead, team: "Security", status: rejected ? "rejected" : done ? "approved" : "pending", at: rejected ? "Nov 27, 09:42" : done ? "Nov 27, 15:02" : undefined, comment: rejected ? "Critical CVE must be patched before prod." : undefined },
    { approver: people.sreLead, team: "SRE", status: done ? "approved" : "pending", at: done ? "Nov 27, 16:30" : undefined },
  ].filter((a) => a.approver.name !== owner.name) as Approval[];
}

function timelineFor(status: ReleaseStatus, owner: Person, created: string): TimelineEvent[] {
  const t: TimelineEvent[] = [
    { at: created, kind: "created", title: "Release candidate created", actor: owner.name, detail: "Cut from main via release pipeline" },
    { at: created, kind: "build", title: "Build & unit tests completed", detail: "GitHub Actions · 11m 42s" },
    { at: created, kind: "scan", title: "Security scan finished", detail: "Snyk, CodeQL, Trivy" },
    { at: created, kind: "ai", title: "Release Steward risk analysis generated", actor: "Steward" },
  ];
  if (status === "Blocked") t.push({ at: "Nov 27, 09:42", kind: "approval", title: "Rejected by Security", actor: "Security Lead", detail: "Critical CVE must be patched before prod." });
  if (status === "Approved" || status === "Deployed" || status === "Rolled back") t.push({ at: "Nov 27, 16:30", kind: "approval", title: "All approvals granted", actor: "CAB" });
  if (status === "Deployed" || status === "Rolled back") t.push({ at: "Nov 28, 06:05", kind: "deploy", title: "Deployed to production", detail: "Canary 10% → 50% → 100%" });
  if (status === "Rolled back") t.push({ at: "Nov 28, 06:41", kind: "alert", title: "Auto-rollback triggered", detail: "p99 latency +340% on /ledger/post" });
  return t.reverse();
}

const ch = (id: string, title: string, author: string, risk: ChangeItem["risk"], area: string, additions: number, deletions: number): ChangeItem => ({ id, title, author, risk, area, additions, deletions });

interface Seed extends Omit<Release, "policyChecks" | "approvals" | "timeline"> {
  timeline?: TimelineEvent[];
}

const seeds: Seed[] = [
  {
    id: "rel-2481",
    name: "Payments API",
    version: "v4.12.0",
    service: "payments-api",
    team: "Payments",
    environment: "Production",
    status: "Pending approval",
    owner: people.paymentsEngineer,
    createdAt: "Nov 27, 11:20",
    scheduledFor: "Mon, Dec 1 · 18:00 SAST",
    summary: "Adds multi-currency settlement, migrates the ledger_entries schema, and upgrades the Stripe SDK.",
    tickets: ["PAY-1182", "PAY-1190", "PAY-1204", "SEC-311"],
    signals: sig({ commits: 47, pullRequests: 9, filesChanged: 64, linesChanged: 2650, testCoverage: 74, coverageDelta: -2, failingTests: 1, flakyTests: 2, highVulns: 2, dbMigrations: 2, configChanges: 3, dependentServices: 7, deployWindowConflict: true, incidentsLast30d: 1, featureFlagged: 35, authorFamiliarity: 66 }),
    changes: [
      ch("#4412", "Multi-currency settlement engine", "Payments Engineer", "High", "settlement/", 1180, 214),
      ch("#4419", "Migrate ledger_entries to partitioned table", "Platform Engineer", "High", "db/migrations/", 312, 40),
      ch("#4421", "Upgrade stripe-node 14 → 16", "Payments Engineer", "Medium", "package.json", 96, 88),
      ch("#4425", "FX rate cache with 5-min TTL", "Payments Manager", "Medium", "fx/", 244, 12),
      ch("#4427", "Idempotency keys for refunds", "Payments Engineer", "Medium", "refunds/", 188, 61),
      ch("#4430", "Settlement dashboards + alerts", "Platform Engineer", "Low", "observability/", 140, 0),
      ch("#4431", "Copy fixes on payout emails", "Frontend Lead", "Low", "templates/", 22, 18),
    ],
  },
  {
    id: "rel-2479",
    name: "Identity Service",
    version: "v2.8.0",
    service: "identity-svc",
    team: "Identity",
    environment: "Production",
    status: "Blocked",
    owner: people.identityEngineer,
    createdAt: "Nov 26, 16:05",
    scheduledFor: "Tue, Dec 2 · 20:00 SAST",
    summary: "Passkey (WebAuthn) support and session token rotation; bumps jsonwebtoken and moves to a new Redis cluster.",
    tickets: ["IAM-640", "IAM-655"],
    signals: sig({ commits: 38, pullRequests: 7, filesChanged: 51, linesChanged: 1900, testCoverage: 81, criticalVulns: 1, highVulns: 3, configChanges: 4, dependentServices: 14, infraChanges: true, featureFlagged: 30, authorFamiliarity: 72, incidentsLast30d: 2 }),
    changes: [
      ch("#2201", "WebAuthn registration & assertion", "Identity Engineer", "High", "auth/passkeys/", 940, 30),
      ch("#2204", "Rotate refresh tokens on use", "Identity Engineer", "High", "sessions/", 260, 120),
      ch("#2208", "Redis cluster migration (Terraform)", "Platform Engineer", "High", "infra/", 180, 64),
      ch("#2210", "jsonwebtoken 8.5 → 9.0", "Identity Engineer", "Medium", "package.json", 12, 12),
    ],
  },
  {
    id: "rel-2483",
    name: "Checkout Web",
    version: "v9.3.1",
    service: "checkout-web",
    team: "Storefront",
    environment: "Production",
    status: "In review",
    owner: people.frontendLead,
    createdAt: "Nov 28, 09:15",
    scheduledFor: "Mon, Dec 1 · 10:00 SAST",
    summary: "New address autocomplete, Apple Pay button refresh, and a11y fixes on the payment step.",
    tickets: ["WEB-2290", "WEB-2301", "WEB-2305"],
    signals: sig({ commits: 22, pullRequests: 6, filesChanged: 40, linesChanged: 2100, testCoverage: 72, coverageDelta: -1, flakyTests: 3, highVulns: 1, configChanges: 2, dependentServices: 3, featureFlagged: 40, authorFamiliarity: 85, incidentsLast30d: 2 }),
    changes: [
      ch("#9810", "Address autocomplete (Places API)", "Frontend Lead", "Medium", "checkout/address/", 620, 140),
      ch("#9814", "Apple Pay button refresh", "Frontend Lead", "Low", "checkout/pay/", 180, 120),
      ch("#9817", "A11y: focus order on payment step", "Frontend Lead", "Low", "checkout/pay/", 90, 44),
    ],
  },
  {
    id: "rel-2488",
    name: "Pricing Engine",
    version: "v2.1.0",
    service: "pricing-engine",
    team: "Monetization",
    environment: "Production",
    status: "Pending approval",
    owner: people.paymentsManager,
    createdAt: "Nov 28, 13:40",
    scheduledFor: "Wed, Dec 3 · 09:00 SAST",
    summary: "Tiered discount rules and a new promotion evaluation order.",
    tickets: ["MON-88", "MON-91"],
    signals: sig({ commits: 19, pullRequests: 5, filesChanged: 27, linesChanged: 1800, testCoverage: 71, coverageDelta: -2, failingTests: 1, highVulns: 1, dbMigrations: 1, configChanges: 2, dependentServices: 7, featureFlagged: 25, authorFamiliarity: 30 }),
    changes: [
      ch("#611", "Tiered discount rule engine", "Payments Manager", "High", "rules/", 720, 210),
      ch("#614", "Promotion evaluation order", "Payments Manager", "Medium", "promotions/", 210, 160),
      ch("#617", "Add discount_tiers table", "Platform Engineer", "Medium", "db/migrations/", 60, 0),
    ],
  },
  {
    id: "rel-2484",
    name: "Search Indexer",
    version: "v3.2.0",
    service: "search-indexer",
    team: "Discovery",
    environment: "Staging",
    status: "Pending approval",
    owner: people.dataEngineer,
    createdAt: "Nov 28, 08:02",
    scheduledFor: "Sun, Nov 30 · 14:00 SAST",
    summary: "Switches embeddings model and re-indexes product catalog incrementally.",
    tickets: ["DSC-402"],
    signals: sig({ commits: 15, pullRequests: 3, filesChanged: 22, linesChanged: 900, testCoverage: 76, infraChanges: true, configChanges: 3, dependentServices: 4, featureFlagged: 10 }),
    changes: [
      ch("#330", "Swap embeddings model to v3", "Data Engineer", "Medium", "embeddings/", 210, 180),
      ch("#334", "Incremental re-index job", "Data Engineer", "Medium", "jobs/", 380, 20),
    ],
  },
  {
    id: "rel-2475",
    name: "Ledger Core",
    version: "v6.0.0",
    service: "ledger-core",
    team: "Payments",
    environment: "Production",
    status: "Rolled back",
    owner: people.platformEngineer,
    createdAt: "Nov 24, 10:30",
    scheduledFor: "Fri, Nov 28 · 06:00 SAST",
    summary: "Major version: new double-entry posting path and connection pool rewrite.",
    tickets: ["LED-77", "LED-80", "LED-81"],
    signals: sig({ commits: 61, pullRequests: 11, filesChanged: 88, linesChanged: 3900, testCoverage: 77, coverageDelta: -1, flakyTests: 1, highVulns: 1, dbMigrations: 1, configChanges: 5, dependentServices: 9, featureFlagged: 10, authorFamiliarity: 55, incidentsLast30d: 2 }),
    changes: [
      ch("#1290", "Double-entry posting path", "Platform Engineer", "High", "posting/", 1600, 900),
      ch("#1295", "Connection pool rewrite", "Platform Engineer", "High", "db/pool/", 420, 380),
    ],
  },
  {
    id: "rel-2486",
    name: "Mobile BFF",
    version: "v5.4.2",
    service: "mobile-bff",
    team: "Mobile",
    environment: "Production",
    status: "Approved",
    owner: people.frontendLead,
    createdAt: "Nov 27, 15:45",
    scheduledFor: "Mon, Dec 1 · 08:00 SAST",
    summary: "Patch: pagination fix on order history and response caching headers.",
    tickets: ["MOB-1501"],
    signals: sig({ commits: 6, pullRequests: 2, filesChanged: 7, linesChanged: 240, testCoverage: 86, dependentServices: 1, featureFlagged: 0 }),
    changes: [ch("#771", "Fix order-history pagination cursor", "Frontend Lead", "Low", "orders/", 64, 22), ch("#773", "Cache-Control on catalog", "Frontend Lead", "Low", "catalog/", 18, 4)],
  },
  {
    id: "rel-2477",
    name: "Notifications",
    version: "v1.19.0",
    service: "notifications",
    team: "Platform",
    environment: "Production",
    status: "Deployed",
    owner: people.platformEngineer,
    createdAt: "Nov 25, 12:00",
    scheduledFor: "Fri, Nov 28 · 06:00 SAST",
    summary: "WhatsApp channel behind flag, template versioning.",
    tickets: ["PLT-930"],
    signals: sig({ commits: 14, pullRequests: 4, filesChanged: 19, linesChanged: 720, testCoverage: 88, coverageDelta: 1, dependentServices: 4, featureFlagged: 80 }),
    changes: [ch("#508", "WhatsApp channel (flagged)", "Platform Engineer", "Low", "channels/", 410, 12), ch("#511", "Template versioning", "Platform Engineer", "Low", "templates/", 200, 60)],
  },
  {
    id: "rel-2487",
    name: "Data Pipeline",
    version: "v0.44.0",
    service: "data-pipeline",
    team: "Data",
    environment: "QA",
    status: "In review",
    owner: people.dataEngineer,
    createdAt: "Nov 28, 15:10",
    scheduledFor: "Tue, Dec 2 · 12:00 SAST",
    summary: "New dbt models for revenue attribution.",
    tickets: ["DATA-219"],
    signals: sig({ commits: 9, pullRequests: 2, filesChanged: 14, linesChanged: 520, testCoverage: 82, dependentServices: 1, featureFlagged: 0 }),
    changes: [ch("#92", "Revenue attribution dbt models", "Data Engineer", "Low", "models/", 480, 40)],
  },
];

export const releases: Release[] = seeds.map((s) => ({
  ...s,
  policyChecks: evaluatePolicies(s.signals, s.environment, s.service),
  approvals: approvalsFor(s.status, s.owner),
  timeline: s.timeline ?? timelineFor(s.status, s.owner, s.createdAt),
}));

export function getRelease(id: string): Release | undefined {
  return releases.find((r) => r.id === id);
}

/** Context the AI layer pulls from the service catalog + incident history. */
export const serviceContext: Record<string, { blast: { service: string; dependency: "direct" | "indirect"; usersAffected: string }[]; incidents: { id: string; title: string; date: string; similarity: number; outcome: string }[] }> = {
  "payments-api": {
    blast: [
      { service: "checkout-web", dependency: "direct", usersAffected: "All paying customers" },
      { service: "ledger-core", dependency: "direct", usersAffected: "Finance ops" },
      { service: "payouts-worker", dependency: "direct", usersAffected: "Merchants (payouts)" },
      { service: "mobile-bff", dependency: "indirect", usersAffected: "iOS / Android checkout" },
      { service: "fraud-scoring", dependency: "indirect", usersAffected: "Risk team" },
    ],
    incidents: [
      { id: "INC-1043", title: "Settlement double-posting after schema migration", date: "Aug 14, 2026", similarity: 87, outcome: "Rolled back · 42 min customer impact" },
      { id: "INC-0988", title: "Stripe SDK upgrade changed webhook signature handling", date: "May 3, 2026", similarity: 74, outcome: "Hotfix · 18 min partial outage" },
      { id: "INC-0911", title: "Friday-evening deploy hit peak traffic, p99 latency breach", date: "Feb 20, 2026", similarity: 61, outcome: "Rolled back · no data loss" },
    ],
  },
  "identity-svc": {
    blast: [
      { service: "every authenticated surface", dependency: "direct", usersAffected: "100% of signed-in users" },
      { service: "mobile-bff", dependency: "direct", usersAffected: "Mobile sessions" },
      { service: "admin-console", dependency: "direct", usersAffected: "Internal staff" },
    ],
    incidents: [{ id: "INC-1012", title: "Token rotation logged out all mobile users", date: "Jul 9, 2026", similarity: 81, outcome: "Rolled back · 1h 10m impact" }],
  },
  "ledger-core": {
    blast: [{ service: "payments-api", dependency: "direct", usersAffected: "All payments" }],
    incidents: [{ id: "INC-1101", title: "Connection pool exhaustion under load", date: "Nov 28, 2026", similarity: 95, outcome: "Auto-rollback · 36 min degraded" }],
  },
};

// ---------------------------------------------------------------------------
// Analytics (12 weeks)
// ---------------------------------------------------------------------------

export const weeks = ["W37", "W38", "W39", "W40", "W41", "W42", "W43", "W44", "W45", "W46", "W47", "W48"];

export const analytics = {
  deploys: {
    success: [31, 34, 29, 38, 41, 37, 44, 46, 43, 49, 52, 54],
    rolledBack: [4, 5, 3, 4, 3, 4, 2, 3, 2, 2, 1, 2],
    blockedByAI: [0, 0, 1, 2, 3, 3, 4, 3, 5, 4, 5, 6],
  },
  leadTimeHours: [52, 49, 47, 44, 40, 38, 33, 30, 28, 26, 23, 21],
  changeFailureRate: [11.4, 12.8, 9.4, 9.5, 6.8, 9.8, 4.3, 6.1, 4.4, 3.9, 1.9, 3.6],
  mttrMinutes: [96, 88, 91, 74, 70, 66, 58, 54, 49, 47, 41, 38],
  approvalHours: [19, 18, 17, 15, 12, 10, 8, 7, 6.5, 6, 5.2, 4.8],
  riskByService: [
    { label: "payments-api", value: 68 },
    { label: "identity-svc", value: 61 },
    { label: "ledger-core", value: 57 },
    { label: "pricing-engine", value: 44 },
    { label: "checkout-web", value: 38 },
    { label: "search-indexer", value: 31 },
    { label: "notifications", value: 17 },
    { label: "mobile-bff", value: 14 },
  ],
  violations: [
    { label: "Coverage below threshold", value: 38 },
    { label: "Deploy window conflict", value: 21 },
    { label: "Unpatched high vulns", value: 17 },
    { label: "Missing rollback plan", value: 12 },
    { label: "Failing required tests", value: 9 },
  ],
  // AI prediction quality: share of releases in each predicted band that caused an incident
  calibration: [
    { band: "Low", predicted: 412, incidents: 4 },
    { band: "Medium", predicted: 198, incidents: 9 },
    { band: "High", predicted: 61, incidents: 11 },
    { band: "Critical", predicted: 19, incidents: 8 },
  ],
};
