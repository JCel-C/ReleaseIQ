/**
 * Change taxonomy: classifies PR/commit text into categories. Pure and deterministic.
 * Each category carries the weights the scoring dimensions use, so tuning happens in one place.
 */

export interface Category {
  id: string;
  label: string;
  pattern: RegExp;
  /** Risk points for the first match, plus per extra match, capped. */
  risk: { first: number; each: number; cap: number };
  business: number; // business-impact weight (0-40)
  technical: number; // technical-impact weight (0-30)
  blast: number; // blast-radius weight (0-25)
  rollback: number; // rollback-complexity weight (0-40)
  rationale: string;
  condition?: string; // deployment condition when this category is present
}

export const CATEGORIES: Category[] = [
  {
    id: "migration",
    label: "Database migrations",
    pattern: /\b(migrat(e|es|ed|ion|ions)|schema change|alter table|add column|drop (column|table)|rename (column|table)|create (table|index)|db\/migrations?|partition(ed|ing)? table)\b/i,
    risk: { first: 12, each: 2, cap: 18 },
    business: 15,
    technical: 25,
    blast: 10,
    rollback: 35,
    rationale: "Schema changes are stateful. They can lock tables during deploy and are not undone by redeploying the previous version.",
    condition: "Verify the down-migration (or expand/contract plan) in staging before production.",
  },
  {
    id: "payments",
    label: "Payments & financial flows",
    pattern: /\b(payments?|payouts?|settlements?|refunds?|invoic\w*|billing|ledger\w*|card payments?|pci|currenc\w*|fx|stripe|checkout|chargebacks?|reconcil\w*)\b/i,
    risk: { first: 8, each: 1, cap: 12 },
    business: 40,
    technical: 10,
    blast: 10,
    rollback: 10,
    rationale: "Touches money movement. Defects cause direct financial loss, and regulators expect evidence of control.",
    condition: "Run payment reconciliation checks during and after rollout.",
  },
  {
    id: "auth",
    label: "Authentication & access control",
    pattern: /\b(auth|authn|authz|authenticat\w*|authori[sz]\w*|oauth\w*|sso|saml|oidc|login|logout|sessions?|(access|refresh|session|auth|api|bearer|id) tokens?|jwt|passwords?|passkeys?|webauthn|permissions?|rbac|iam|mfa|2fa|user roles?)\b/i,
    risk: { first: 8, each: 1, cap: 12 },
    business: 30,
    technical: 12,
    blast: 20,
    rollback: 10,
    rationale: "Every signed-in user depends on auth. Failures lock customers out or widen access.",
    condition: "Require a security reviewer and monitor login success rate during rollout.",
  },
  {
    id: "security",
    label: "Security-sensitive changes",
    pattern: /\b(cve-\d{4}-\d+|vulnerab\w*|security|xss|csrf|ssrf|injection|sanitiz\w*|encrypt\w*|decrypt\w*|secrets?|crypto\w*)\b/i,
    risk: { first: 6, each: 1, cap: 9 },
    business: 25,
    technical: 10,
    blast: 10,
    rollback: 5,
    rationale: "Security changes are high-consequence. Regressions can expose data or reopen vulnerabilities.",
    condition: "Attach security scan results to the change record.",
  },
  {
    id: "infra",
    label: "Infrastructure changes",
    pattern: /\b(terraform|helm|k8s|kubernetes|dockerfile|docker|infra\w*|ansible|cloudformation|bicep|nginx|load balancer|autoscal\w*|cluster|vpc|dns)\b/i,
    risk: { first: 7, each: 1, cap: 10 },
    business: 10,
    technical: 20,
    blast: 20,
    rollback: 20,
    rationale: "Infrastructure changes affect everything running on it and roll back separately from the application.",
    condition: "Apply infrastructure changes separately, ahead of the application deploy.",
  },
  {
    id: "config",
    label: "Runtime configuration",
    pattern: /\b(config\w*|env(ironment)? var\w*|\.env|settings|runtime flag|yaml|properties)\b/i,
    risk: { first: 4, each: 1, cap: 6 },
    business: 5,
    technical: 8,
    blast: 10,
    rollback: 10,
    rationale: "Config drift between environments is a common cause of release incidents.",
    condition: "Diff runtime configuration against production before deploying.",
  },
  {
    id: "dependency",
    label: "Dependency upgrades",
    pattern: /\b(bump(s|ed)?|upgrad\w*|downgrad\w*|deps|renovate|dependabot|package-lock|lockfile|go\.sum|sdk version|(update[sd]?|upgrade[sd]?|bump(s|ed)?|pin(s|ned)?) (the |all |npm |go |python )?dependenc\w*|dependenc\w* (update|upgrade|bump)\w*)\b/i,
    risk: { first: 3, each: 1, cap: 6 },
    business: 5,
    technical: 12,
    blast: 10,
    rollback: 5,
    rationale: "Third-party upgrades change behaviour outside your own code review.",
  },
  {
    id: "api",
    label: "API & integration contracts",
    pattern: /\b(api|endpoints?|graphql|grpc|protobuf|proto|openapi|swagger|webhooks?|(api|interface|consumer|service) contracts?|contract tests?|public interface|response format|payload)\b/i,
    risk: { first: 5, each: 1, cap: 8 },
    business: 20,
    technical: 15,
    blast: 20,
    rollback: 10,
    rationale: "Contract changes ripple to consumers you don't deploy, such as partners, mobile apps and other services.",
    condition: "Confirm consumers are compatible (contract tests or versioned endpoint).",
  },
  {
    id: "customer",
    label: "Customer-facing surfaces",
    pattern: /\b(ui|ux|frontend|front-end|onboarding|mobile|ios|android|screens?|pages?|emails?|notifications?|copy|a11y|accessibility)\b/i,
    risk: { first: 2, each: 1, cap: 4 },
    business: 15,
    technical: 5,
    blast: 5,
    rollback: 0,
    rationale: "Customers see these changes directly. Regressions are visible but usually easy to revert.",
  },
  {
    id: "data",
    label: "Data processing & integrity",
    pattern: /\b(backfill\w*|batch jobs?|etl|cron|scheduler|data fix|data migration|dedup\w*|idempoten\w*|consisten\w*|reporting|exports?)\b/i,
    risk: { first: 5, each: 1, cap: 8 },
    business: 15,
    technical: 12,
    blast: 10,
    rollback: 20,
    rationale: "Data jobs can corrupt or duplicate records, and redeploying doesn't undo writes that already happened.",
    condition: "Snapshot affected tables and run jobs in dry-run mode first.",
  },
  {
    id: "performance",
    label: "Performance & concurrency",
    pattern: /\b(perf\w*|cach(e|ing|ed)|latency|connection pool|pool(ing)?|concurren\w*|threads?|async|queues?|throughput|timeouts?|retr(y|ies)|rate limit\w*)\b/i,
    risk: { first: 4, each: 1, cap: 6 },
    business: 5,
    technical: 15,
    blast: 10,
    rollback: 5,
    rationale: "Concurrency and caching bugs often only show under production load.",
    condition: "Watch p95/p99 latency and error budget burn during canary.",
  },
  {
    id: "shared",
    label: "Shared / core modules",
    pattern: /\b(core|common|shared|platform|framework|middleware|base (class|module)|utils?|libs?)\b/i,
    risk: { first: 3, each: 1, cap: 5 },
    business: 5,
    technical: 12,
    blast: 15,
    rollback: 0,
    rationale: "Shared code is imported widely, so a defect surfaces in many places at once.",
  },
];

export const MARKERS = {
  breaking: /(^|\n)\s*\w+(\([^)]*\))?!:|BREAKING[ -]CHANGE/,
  revert: /^\s*revert\b|^Revert "/i,
  hotfix: /\b(hotfix|hot-fix|urgent|emergency|critical fix|sev[- ]?[12]|incident)\b/i,
  flag: /\b(feature[- ]?flags?|behind (a )?flag|flagged|toggle|kill[- ]?switch|dark launch|canary)\b/i,
  test: /\b(tests?|specs?|coverage|e2e|unit test|integration test)\b|^test(\(.+\))?:/i,
  destructive: /\b(drop (column|table)|rename (column|table)|delete from|truncate|backfill|irreversible|one-way)\b/i,
  docsOnly: /^(docs|chore\(docs\)|style)(\(.+\))?:/i,
  mergeNoise: /^Merge (branch|remote-tracking branch) /,
};

const SCOPE = /^\s*(\w+)\(([\w\-./ ]+)\)!?:/;

export function conventionalScope(text: string): string | null {
  const m = text.match(SCOPE);
  return m ? m[2].trim().toLowerCase() : null;
}

/** Commit trailers, bot footers and URLs carry no information about the change itself. */
const TRAILER = /^\s*(co-authored-by|signed-off-by|reviewed-by|acked-by|tested-by|reported-by|helped-by|claude-session|change-id)\s*:.*$/gim;
const FOOTER = /^.*\bgenerated with\b.*$/gim;
export function cleanText(text: string): string {
  return text.replace(TRAILER, "").replace(FOOTER, "").replace(/https?:\/\/\S+/g, "").replace(/\n{3,}/g, "\n\n").trim();
}

/** Occurrences of a category pattern in a text. */
export function countMatches(pattern: RegExp, text: string): number {
  return (text.match(new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : pattern.flags + "g")) ?? []).length;
}

export function matchCategories(text: string): string[] {
  return CATEGORIES.filter((c) => c.pattern.test(text)).map((c) => c.id);
}

export const categoryById = Object.fromEntries(CATEGORIES.map((c) => [c.id, c])) as Record<string, Category>;
