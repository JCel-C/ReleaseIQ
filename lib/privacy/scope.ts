/**
 * Every table that holds an organisation's data, with how to find its rows from the workspace
 * owner's user id. The same list drives the export (what a customer gets) and the deletion check
 * (nothing may be left behind). A new table that stores customer data must be added here;
 * tests/privacy.test.mts fails if a table with a workspace column isn't listed.
 */
export interface ScopedTable {
  table: string;
  /** SQL condition; every `?` is the workspace owner's user id. */
  where: string;
  /** Columns left out of the export (secrets). Columns ending in `_enc` are always left out. */
  omit?: string[];
  /** Kept out of the export (sessions, sign-in state): deleted, but not part of "your data". */
  internal?: boolean;
}

const REPOS = `repository_id IN (SELECT id FROM repositories WHERE user_id = ?)`;
const RELEASES = `release_id IN (SELECT r.id FROM releases r JOIN repositories p ON p.id = r.repository_id WHERE p.user_id = ?)`;
const ASSESSMENTS = `assessment_id IN (SELECT a.id FROM release_assessments a JOIN repositories p ON p.id = a.repository_id WHERE p.user_id = ?)`;
/** The owner plus members who have signed in. */
export const PEOPLE = `(SELECT ? UNION SELECT user_id FROM team_members WHERE owner_user_id = ? AND user_id IS NOT NULL)`;

export const SCOPED_TABLES: ScopedTable[] = [
  { table: "organizations", where: `owner_user_id = ?` },
  { table: "org_billing", where: `org_id IN (SELECT id FROM organizations WHERE owner_user_id = ?)` },
  { table: "users", where: `id IN ${PEOPLE}`, omit: ["avatar_url"] },
  { table: "team_members", where: `owner_user_id = ?` },
  { table: "member_entra", where: `member_id IN (SELECT id FROM team_members WHERE owner_user_id = ?)` },
  { table: "entra_users", where: `user_id IN ${PEOPLE}` },
  { table: "entra_settings", where: `owner_user_id = ?` },
  { table: "legal_acceptances", where: `user_id IN ${PEOPLE}` },
  { table: "repositories", where: `user_id = ?` },
  { table: "repository_webhooks", where: REPOS },
  { table: "github_installations", where: `user_id = ?` },
  { table: "repository_methodology", where: REPOS },
  { table: "repository_manifests", where: REPOS },
  { table: "sync_runs", where: REPOS },
  { table: "repository_sync_problems", where: REPOS },
  { table: "pull_requests", where: REPOS },
  { table: "commits", where: REPOS },
  { table: "releases", where: REPOS },
  { table: "release_assessments", where: REPOS },
  { table: "assessment_explanations", where: ASSESSMENTS },
  { table: "assessment_narratives", where: ASSESSMENTS },
  { table: "assessment_documents", where: ASSESSMENTS },
  { table: "release_memory", where: REPOS },
  { table: "release_outcomes", where: RELEASES },
  { table: "pr_assessments", where: REPOS },
  { table: "incidents", where: `user_id = ?` },
  { table: "incident_releases", where: `incident_id IN (SELECT id FROM incidents WHERE user_id = ?)` },
  { table: "policies", where: `user_id = ?` },
  { table: "approvals", where: `user_id = ?` },
  { table: "workspace_settings", where: `user_id = ?` },
  { table: "service_costs", where: `user_id = ?` },
  { table: "custom_methodologies", where: `owner_user_id = ?` },
  { table: "work_item_connectors", where: `user_id = ?` },
  { table: "work_items", where: `connector_id IN (SELECT id FROM work_item_connectors WHERE user_id = ?)` },
  { table: "work_item_plans", where: `connector_id IN (SELECT id FROM work_item_connectors WHERE user_id = ?)` },
  { table: "work_item_plan_members", where: `connector_id IN (SELECT id FROM work_item_connectors WHERE user_id = ?)` },
  { table: "pipeline_connectors", where: `user_id = ?` },
  { table: "pipeline_runs", where: `user_id = ?` },
  { table: "test_reports", where: `user_id = ?` },
  { table: "upload_tokens", where: `user_id = ?`, omit: ["token_hash"] },
  { table: "ai_requests", where: `user_id = ?` },
  { table: "ai_providers", where: `user_id = ?` },
  { table: "deployment_protection", where: `user_id = ?` },
  { table: "deployment_reviews", where: `user_id = ?` },
  { table: "audit_events", where: `user_id = ?` },
  // Sign-in state: deleted with the people, never exported.
  { table: "github_accounts", where: `user_id IN ${PEOPLE}`, internal: true },
  { table: "github_token_renewals", where: `user_id IN ${PEOPLE}`, internal: true },
  { table: "sessions", where: `user_id IN ${PEOPLE}`, internal: true },
  { table: "session_state", where: `session_id IN (SELECT id FROM sessions WHERE user_id IN ${PEOPLE})`, internal: true },
  { table: "user_mfa", where: `user_id IN ${PEOPLE}`, internal: true },
  { table: "mfa_recovery_codes", where: `user_id IN ${PEOPLE}`, internal: true },
  { table: "auth_failures", where: `user_id IN ${PEOPLE}`, internal: true },
  { table: "notification_reads", where: `user_id IN ${PEOPLE}`, internal: true },
];

/** Tables with no customer data (platform-wide), checked by the test so new tables get a decision. */
export const UNSCOPED_TABLES = ["demo_requests", "error_groups", "error_hits", "monitor_state", "stripe_events", "org_deletions", "audit_erasures"];

export const placeholders = (where: string) => (where.match(/\?/g) ?? []).length;
