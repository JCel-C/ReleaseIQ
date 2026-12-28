-- ReleaseIQ local database schema (SQLite)
-- Applied automatically on first connection by lib/db/index.ts.
-- Every statement is idempotent so it is safe to run on each start.

PRAGMA foreign_keys = ON;

-- People who sign in to ReleaseIQ (one row per GitHub identity)
CREATE TABLE IF NOT EXISTS users (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  github_id       INTEGER NOT NULL UNIQUE,
  login           TEXT    NOT NULL,
  name            TEXT,
  email           TEXT,
  avatar_url      TEXT,
  created_at      TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at      TEXT    NOT NULL DEFAULT (datetime('now'))
);

-- OAuth credentials. The access token is AES-256-GCM encrypted with SESSION_SECRET.
CREATE TABLE IF NOT EXISTS github_accounts (
  user_id           INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  access_token_enc  TEXT    NOT NULL,
  token_type        TEXT    NOT NULL DEFAULT 'bearer',
  scopes            TEXT    NOT NULL DEFAULT '',
  connected_at      TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at        TEXT    NOT NULL DEFAULT (datetime('now'))
);

-- Browser sessions (cookie value = id)
CREATE TABLE IF NOT EXISTS sessions (
  id          TEXT    PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  expires_at  TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

-- Repositories a user has connected to ReleaseIQ
CREATE TABLE IF NOT EXISTS repositories (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id           INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  github_id         INTEGER NOT NULL,
  owner             TEXT    NOT NULL,
  name              TEXT    NOT NULL,
  full_name         TEXT    NOT NULL,
  description       TEXT,
  private           INTEGER NOT NULL DEFAULT 0,
  default_branch    TEXT    NOT NULL DEFAULT 'main',
  language          TEXT,
  html_url          TEXT    NOT NULL,
  pushed_at         TEXT,
  connected_at      TEXT    NOT NULL DEFAULT (datetime('now')),
  last_synced_at    TEXT,
  UNIQUE (user_id, github_id)
);

CREATE TABLE IF NOT EXISTS pull_requests (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  repository_id   INTEGER NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  github_id       INTEGER NOT NULL,
  number          INTEGER NOT NULL,
  title           TEXT    NOT NULL,
  body            TEXT,
  state           TEXT    NOT NULL,            -- open | closed
  draft           INTEGER NOT NULL DEFAULT 0,
  merged          INTEGER NOT NULL DEFAULT 0,
  author_login    TEXT,
  head_ref        TEXT,
  base_ref        TEXT,
  merge_commit_sha TEXT,
  labels          TEXT    NOT NULL DEFAULT '[]', -- JSON array of label names
  html_url        TEXT    NOT NULL,
  created_at      TEXT    NOT NULL,
  updated_at      TEXT    NOT NULL,
  closed_at       TEXT,
  merged_at       TEXT,
  imported_at     TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (repository_id, number)
);
CREATE INDEX IF NOT EXISTS idx_prs_repo_updated ON pull_requests(repository_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS commits (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  repository_id   INTEGER NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  sha             TEXT    NOT NULL,
  message         TEXT    NOT NULL,
  author_name     TEXT,
  author_email    TEXT,
  author_login    TEXT,
  committed_at    TEXT    NOT NULL,
  parent_count    INTEGER NOT NULL DEFAULT 1,
  html_url        TEXT    NOT NULL,
  imported_at     TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (repository_id, sha)
);
CREATE INDEX IF NOT EXISTS idx_commits_repo_date ON commits(repository_id, committed_at DESC);

CREATE TABLE IF NOT EXISTS releases (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  repository_id   INTEGER NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  github_id       INTEGER NOT NULL,
  tag_name        TEXT    NOT NULL,
  name            TEXT,
  body            TEXT,
  draft           INTEGER NOT NULL DEFAULT 0,
  prerelease      INTEGER NOT NULL DEFAULT 0,
  target_commitish TEXT,
  author_login    TEXT,
  html_url        TEXT    NOT NULL,
  created_at      TEXT    NOT NULL,
  published_at    TEXT,
  imported_at     TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (repository_id, github_id)
);
CREATE INDEX IF NOT EXISTS idx_releases_repo_date ON releases(repository_id, published_at DESC);

-- Audit trail of every import
CREATE TABLE IF NOT EXISTS sync_runs (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  repository_id   INTEGER NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  status          TEXT    NOT NULL,            -- running | succeeded | failed
  scope           TEXT    NOT NULL,            -- JSON: {"pulls":true,"commits":true,"releases":true}
  pulls_imported    INTEGER NOT NULL DEFAULT 0,
  commits_imported  INTEGER NOT NULL DEFAULT 0,
  releases_imported INTEGER NOT NULL DEFAULT 0,
  error           TEXT,
  started_at      TEXT    NOT NULL DEFAULT (datetime('now')),
  finished_at     TEXT
);
CREATE INDEX IF NOT EXISTS idx_sync_runs_repo ON sync_runs(repository_id, started_at DESC);

-- ---------------------------------------------------------------------------
-- Release Intelligence Engine (lib/engine). One current assessment per release.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS release_assessments (
  id                      INTEGER PRIMARY KEY AUTOINCREMENT,
  release_id              INTEGER NOT NULL UNIQUE REFERENCES releases(id) ON DELETE CASCADE,
  repository_id           INTEGER NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  engine_version          TEXT    NOT NULL,
  input_hash              TEXT    NOT NULL,   -- sha256 of all inputs: same hash ⇒ same result
  risk_score              INTEGER NOT NULL,   -- 1-100
  risk_level              TEXT    NOT NULL,   -- Low | Medium | High | Critical
  confidence_score        INTEGER NOT NULL,   -- 5-100
  confidence_level        TEXT    NOT NULL,   -- Low | Medium | High
  business_impact_score   INTEGER NOT NULL,
  business_impact_level   TEXT    NOT NULL,   -- Low | Moderate | High | Critical
  business_impact_summary TEXT    NOT NULL,
  technical_impact_score  INTEGER NOT NULL,
  technical_impact_level  TEXT    NOT NULL,
  technical_impact_summary TEXT   NOT NULL,
  blast_radius_score      INTEGER NOT NULL,
  blast_radius_level      TEXT    NOT NULL,   -- Contained | Moderate | Wide | Extensive
  blast_radius_summary    TEXT    NOT NULL,
  blast_radius_components TEXT    NOT NULL DEFAULT '[]',  -- JSON array
  rollback_score          INTEGER NOT NULL,
  rollback_level          TEXT    NOT NULL,   -- Low | Medium | High | Very high
  rollback_summary        TEXT    NOT NULL,
  rollback_strategy       TEXT    NOT NULL,
  recommendation          TEXT    NOT NULL,   -- Approve | Approve with conditions | Delay | Block
  recommendation_summary  TEXT    NOT NULL,
  conditions              TEXT    NOT NULL DEFAULT '[]',  -- JSON array
  risk_summary            TEXT    NOT NULL,
  confidence_summary      TEXT    NOT NULL,
  release_summary         TEXT    NOT NULL,
  signals                 TEXT    NOT NULL,   -- JSON SignalSnapshot
  attributed_pulls        TEXT    NOT NULL DEFAULT '[]',  -- JSON PR numbers in the release window
  attributed_commits      TEXT    NOT NULL DEFAULT '[]',  -- JSON commit SHAs in the release window
  assessed_at             TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_assessments_repo ON release_assessments(repository_id, risk_score DESC);

-- The assessment as one canonical document: the source of truth for Assessment Delivery.
-- PR comment, email, executive brief, CAB packet and evidence pack are all rendered from this row.
CREATE TABLE IF NOT EXISTS assessment_documents (
  assessment_id   INTEGER PRIMARY KEY REFERENCES release_assessments(id) ON DELETE CASCADE,
  engine_version  TEXT    NOT NULL,
  input_hash      TEXT    NOT NULL,
  content_sha256  TEXT    NOT NULL,   -- sha256 of content: proves the document was not altered
  content         TEXT    NOT NULL,   -- canonical JSON (sorted keys) of the full Assessment
  created_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- One row per scoring rule that fired: the "why" behind every number.
CREATE TABLE IF NOT EXISTS assessment_explanations (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  assessment_id   INTEGER NOT NULL REFERENCES release_assessments(id) ON DELETE CASCADE,
  dimension       TEXT    NOT NULL,   -- risk | confidence | business_impact | technical_impact | blast_radius | rollback | recommendation
  rule_key        TEXT    NOT NULL,   -- stable id, e.g. risk.change.migration
  label           TEXT    NOT NULL,
  points          REAL    NOT NULL,   -- contribution to the dimension score (negative reduces)
  max_points      REAL,
  rationale       TEXT    NOT NULL,
  evidence        TEXT    NOT NULL DEFAULT '[]',  -- JSON [{kind, ref, title}]
  position        INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_explanations_assessment ON assessment_explanations(assessment_id, dimension, position);

-- Risk Explanation v2: audience-ready narrative per assessment (JSON, see lib/engine/narrative.ts)
CREATE TABLE IF NOT EXISTS assessment_narratives (
  assessment_id      INTEGER PRIMARY KEY REFERENCES release_assessments(id) ON DELETE CASCADE,
  narrative_version  TEXT    NOT NULL,
  content            TEXT    NOT NULL,   -- JSON RiskNarrative
  created_at         TEXT    NOT NULL DEFAULT (datetime('now'))
);

-- Dependency graph inputs: manifest files fetched from each repository's default branch
-- (.releaseiq.yml, catalog-info.yaml, package.json, go.mod, requirements.txt, pom.xml). See lib/graph.
CREATE TABLE IF NOT EXISTS repository_manifests (
  repository_id INTEGER NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  path          TEXT    NOT NULL,
  sha           TEXT    NOT NULL,
  content       TEXT    NOT NULL,
  fetched_at    TEXT    NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (repository_id, path)
);

-- ---------------------------------------------------------------------------
-- Release Memory (lib/memory): one permanent entry per assessed release
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS release_memory (
  release_id            INTEGER PRIMARY KEY REFERENCES releases(id) ON DELETE CASCADE,
  repository_id         INTEGER NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  service               TEXT    NOT NULL,
  tag                   TEXT    NOT NULL,
  published_at          TEXT    NOT NULL,
  -- decision-time snapshot: frozen at first assessment, never overwritten
  decision_risk_score   INTEGER NOT NULL,
  decision_risk_level   TEXT    NOT NULL,
  decision_confidence   INTEGER NOT NULL,
  decision_recommendation TEXT  NOT NULL,
  decision_engine_version TEXT  NOT NULL,
  decision_input_hash   TEXT    NOT NULL,
  decision_summary      TEXT    NOT NULL,
  captured_at           TEXT    NOT NULL DEFAULT (datetime('now')),
  -- fingerprint for similarity search: refreshed when the inputs change
  features              TEXT    NOT NULL,  -- JSON ReleaseFeatures
  updated_at            TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_memory_repo ON release_memory(repository_id, published_at DESC);

CREATE TABLE IF NOT EXISTS release_outcomes (
  release_id   INTEGER PRIMARY KEY REFERENCES releases(id) ON DELETE CASCADE,
  status       TEXT    NOT NULL,   -- success | degraded | hotfixed | rolled_back | incident | not_deployed
  source       TEXT    NOT NULL,   -- manual | inferred (manual is never overwritten by inference)
  confidence   REAL    NOT NULL,
  evidence     TEXT    NOT NULL DEFAULT '[]',
  notes        TEXT,
  deployed_at  TEXT,
  recorded_by  INTEGER REFERENCES users(id),
  recorded_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS incidents (
  id                      INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id                 INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  external_ref            TEXT    NOT NULL,   -- e.g. INC-1043 (ServiceNow / PagerDuty / Jira id)
  title                   TEXT    NOT NULL,
  severity                TEXT    NOT NULL,   -- SEV1 | SEV2 | SEV3 | SEV4
  started_at              TEXT    NOT NULL,
  resolved_at             TEXT,
  customer_impact_minutes INTEGER,
  summary                 TEXT,               -- root cause / lesson learned
  created_at              TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (user_id, external_ref)
);

CREATE TABLE IF NOT EXISTS incident_releases (
  incident_id  INTEGER NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  release_id   INTEGER NOT NULL REFERENCES releases(id) ON DELETE CASCADE,
  relation     TEXT    NOT NULL,   -- caused | contributed | related
  PRIMARY KEY (incident_id, release_id)
);
CREATE INDEX IF NOT EXISTS idx_incident_releases_release ON incident_releases(release_id);

-- ---------------------------------------------------------------------------
-- Live ingestion (lib/live). Open pull requests scored as release candidates, and the
-- GitHub webhook ReleaseIQ manages on each connected repository.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS pr_assessments (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  repository_id   INTEGER NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  number          INTEGER NOT NULL,
  title           TEXT    NOT NULL,
  author_login    TEXT,
  html_url        TEXT    NOT NULL,
  head_sha        TEXT,
  state           TEXT    NOT NULL DEFAULT 'open',   -- open | closed | merged
  pr_updated_at   TEXT    NOT NULL,                  -- re-assessed when the PR changes
  engine_version  TEXT    NOT NULL,
  input_hash      TEXT    NOT NULL,
  risk_score      INTEGER NOT NULL,
  risk_level      TEXT    NOT NULL,
  decision        TEXT    NOT NULL,
  content         TEXT    NOT NULL,                  -- canonical JSON of the Assessment
  assessed_at     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (repository_id, number)
);
CREATE INDEX IF NOT EXISTS idx_pr_assessments_open ON pr_assessments(state, risk_score DESC);

CREATE TABLE IF NOT EXISTS repository_webhooks (
  repository_id    INTEGER PRIMARY KEY REFERENCES repositories(id) ON DELETE CASCADE,
  hook_id          INTEGER,
  url              TEXT,
  status           TEXT    NOT NULL,   -- active | failed | skipped
  last_error       TEXT,
  last_delivery_at TEXT,
  updated_at       TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- GitHub App installations a workspace added (lib/github/app.ts). The installation on a repository's
-- owner is used to read it; GitHub sends installation webhooks by installation id.
CREATE TABLE IF NOT EXISTS github_installations (
  user_id              INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,  -- workspace
  installation_id      INTEGER NOT NULL,
  account_login        TEXT    NOT NULL,
  account_type         TEXT    NOT NULL,   -- Organization | User
  repository_selection TEXT    NOT NULL,   -- all | selected
  suspended_at         TEXT,
  added_by             TEXT,
  created_at           TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at           TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (user_id, installation_id)
);
CREATE INDEX IF NOT EXISTS idx_github_installations_id ON github_installations(installation_id);

-- ---------------------------------------------------------------------------
-- Governance (lib/governance): policies, approvals, tamper-evident audit log.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS policies (
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key         TEXT    NOT NULL,              -- catalogue id, e.g. max-risk
  mode        TEXT    NOT NULL,              -- block | warn | off
  params      TEXT    NOT NULL DEFAULT '{}', -- JSON thresholds
  updated_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_by  TEXT,
  PRIMARY KEY (user_id, key)
);

-- One row per required role per change per assessment (input hash). A new assessment
-- supersedes open requests, so approvals always refer to the code that was assessed.
CREATE TABLE IF NOT EXISTS approvals (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  repository_id   INTEGER NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  subject_type    TEXT    NOT NULL,          -- release | pr
  subject_ref     INTEGER NOT NULL,          -- release id or PR number
  subject_label   TEXT    NOT NULL,          -- "v1.2.0" or "PR #12"
  author_login    TEXT,
  input_hash      TEXT    NOT NULL,
  role            TEXT    NOT NULL,
  reason          TEXT    NOT NULL,
  status          TEXT    NOT NULL DEFAULT 'pending',   -- pending | approved | rejected | superseded
  decided_by      TEXT,
  decided_at      TEXT,
  comment         TEXT,
  created_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (repository_id, subject_type, subject_ref, input_hash, role)
);
CREATE INDEX IF NOT EXISTS idx_approvals_user_status ON approvals(user_id, status);

-- Append-only, hash-chained: hash = sha256(prev_hash + canonical event). Editing or deleting
-- any row breaks the chain from that point (verifyAuditChain).
CREATE TABLE IF NOT EXISTS audit_events (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  at              TEXT    NOT NULL,
  user_id         INTEGER,                   -- whose workspace (null = system)
  actor           TEXT    NOT NULL,          -- login, "github" or "system"
  action          TEXT    NOT NULL,          -- e.g. approval.approved
  repository_id   INTEGER,
  subject         TEXT,                      -- "contoso/payments PR #12"
  summary         TEXT    NOT NULL,
  details         TEXT    NOT NULL DEFAULT '{}',
  prev_hash       TEXT    NOT NULL,
  hash            TEXT    NOT NULL UNIQUE
);
CREATE INDEX IF NOT EXISTS idx_audit_user_at ON audit_events(user_id, id DESC);

-- ---------------------------------------------------------------------------
-- Notifications (lib/notifications.ts). The feed itself is derived from approvals,
-- gates, syncs, assessments and the audit log; only "read up to" is stored.
CREATE TABLE IF NOT EXISTS notification_reads (
  user_id       INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  last_read_at  TEXT    NOT NULL
);

-- ---------------------------------------------------------------------------
-- Team (lib/team.ts). The person who connects repositories owns the workspace; members are
-- added by GitHub username, see the owner's data when they sign in, and may only decide
-- approvals for the roles they hold. A row for the owner's own login sets the owner's roles.
CREATE TABLE IF NOT EXISTS team_members (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  login           TEXT    NOT NULL COLLATE NOCASE,   -- GitHub username
  roles           TEXT    NOT NULL DEFAULT '[]',     -- JSON array of approval roles
  is_admin        INTEGER NOT NULL DEFAULT 0,
  user_id         INTEGER REFERENCES users(id) ON DELETE SET NULL,  -- set on first sign-in
  added_by        TEXT    NOT NULL,
  added_at        TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (owner_user_id, login)
);
CREATE INDEX IF NOT EXISTS idx_team_members_login ON team_members(login);

-- ---------------------------------------------------------------------------
-- Workspace settings (lib/workspace.ts): delivery methodology per repository, downtime cost per
-- service, currency and defaults. Keyed by the workspace owner's user id.
CREATE TABLE IF NOT EXISTS workspace_settings (
  user_id     INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  settings    TEXT    NOT NULL DEFAULT '{}',   -- JSON: { currency, defaultMethodology, costByCriticality }
  updated_by  TEXT,
  updated_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS repository_methodology (
  repository_id INTEGER PRIMARY KEY REFERENCES repositories(id) ON DELETE CASCADE,
  methodology   TEXT    NOT NULL,
  set_by        TEXT    NOT NULL,
  set_at        TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Downtime cost per hour for a service in the dependency graph (graph node id), in the workspace currency.
CREATE TABLE IF NOT EXISTS service_costs (
  user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  service        TEXT    NOT NULL,
  cost_per_hour  REAL    NOT NULL,
  set_by         TEXT    NOT NULL,
  set_at         TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (user_id, service)
);

-- ---------------------------------------------------------------------------
-- Work item connectors (lib/workitems/): Jira and Azure DevOps. Secrets are encrypted with
-- SESSION_SECRET and never returned to the browser. Work items are a cache, refreshed after syncs.
CREATE TABLE IF NOT EXISTS work_item_connectors (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind          TEXT    NOT NULL,                 -- jira | azure
  base_url      TEXT    NOT NULL,                 -- https://acme.atlassian.net or https://dev.azure.com/acme
  username      TEXT,                             -- Jira Cloud account email (null = bearer token)
  secret_enc    TEXT    NOT NULL,                 -- encrypted API token / PAT
  projects      TEXT    NOT NULL DEFAULT '[]',    -- JSON: Jira project keys to recognise (empty = any)
  last_sync_at  TEXT,
  last_error    TEXT,
  created_by    TEXT    NOT NULL,
  created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (user_id, kind)
);

CREATE TABLE IF NOT EXISTS work_items (
  connector_id  INTEGER NOT NULL REFERENCES work_item_connectors(id) ON DELETE CASCADE,
  key           TEXT    NOT NULL,                 -- PAY-1182 or 1234
  type          TEXT    NOT NULL,                 -- as named by the tracker: Epic, Story, User Story, Task…
  level         TEXT    NOT NULL,                 -- epic | feature | story | task | bug | other
  title         TEXT    NOT NULL,
  status        TEXT    NOT NULL,
  status_category TEXT  NOT NULL DEFAULT 'todo',  -- todo | doing | done
  parent_key    TEXT,
  url           TEXT    NOT NULL,
  fetched_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  missing       INTEGER NOT NULL DEFAULT 0,       -- referenced but not found (404 / no access)
  PRIMARY KEY (connector_id, key)
);

-- Sprints, fix versions (Jira) and iterations (Azure DevOps) that work items are planned in (lib/readiness).
-- Learnt from the items ReleaseIQ fetches, from each Jira project's versions and each Azure project's iterations.
CREATE TABLE IF NOT EXISTS work_item_plans (
  connector_id    INTEGER NOT NULL REFERENCES work_item_connectors(id) ON DELETE CASCADE,
  plan_key        TEXT    NOT NULL,          -- version:10010 | sprint:37 | iteration:Payments\Sprint 12
  kind            TEXT    NOT NULL,          -- version | sprint | iteration
  name            TEXT    NOT NULL,
  project         TEXT,                      -- Jira project key / Azure DevOps project
  state           TEXT    NOT NULL,          -- future | active | closed
  start_date      TEXT,                      -- YYYY-MM-DD
  end_date        TEXT,                      -- YYYY-MM-DD (sprint end, version release date, iteration finish)
  url             TEXT,
  members_fetched_at TEXT,                   -- when every item in it was last listed from the tracker
  updated_at      TEXT    NOT NULL,
  PRIMARY KEY (connector_id, plan_key)
);

-- Which cached work items are in which plan.
CREATE TABLE IF NOT EXISTS work_item_plan_members (
  connector_id    INTEGER NOT NULL REFERENCES work_item_connectors(id) ON DELETE CASCADE,
  plan_key        TEXT    NOT NULL,
  item_key        TEXT    NOT NULL,
  PRIMARY KEY (connector_id, plan_key, item_key)
);
CREATE INDEX IF NOT EXISTS idx_plan_members_item ON work_item_plan_members(connector_id, item_key);

-- ---------------------------------------------------------------------------
-- CI/CD pipelines (lib/pipelines/): connectors for AWS Developer Tools, Azure Pipelines, Jenkins and
-- GitLab CI (GitHub Actions uses the GitHub connection). Secrets encrypted with SESSION_SECRET.
-- Runs are a cache matched to releases and pull requests by commit SHA.
CREATE TABLE IF NOT EXISTS pipeline_connectors (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider      TEXT    NOT NULL,                 -- aws | azure | jenkins | gitlab
  base_url      TEXT,                             -- Azure org URL, Jenkins URL, GitLab URL (null for AWS)
  username      TEXT,                             -- AWS access key id, Jenkins user
  secret_enc    TEXT    NOT NULL,                 -- AWS secret key / PAT / API token, encrypted
  config        TEXT    NOT NULL DEFAULT '{}',    -- JSON: { region } | { projects } | { jobs }
  last_sync_at  TEXT,
  last_error    TEXT,
  created_by    TEXT    NOT NULL,
  created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (user_id, provider)
);

CREATE TABLE IF NOT EXISTS pipeline_runs (
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider      TEXT    NOT NULL,                 -- github | aws | azure | jenkins | gitlab
  run_id        TEXT    NOT NULL,
  tool          TEXT    NOT NULL,                 -- GitHub Actions, AWS CodePipeline, AWS CodeBuild, AWS CodeDeploy, …
  kind          TEXT    NOT NULL,                 -- pipeline | build | deploy
  pipeline      TEXT    NOT NULL,                 -- workflow / pipeline / project / job / deployment group
  status        TEXT    NOT NULL,                 -- succeeded | failed | running | cancelled | other
  commit_sha    TEXT    NOT NULL,
  branch        TEXT,
  environment   TEXT,                             -- deploy target, when known
  stages        TEXT    NOT NULL DEFAULT '[]',    -- JSON: [{ name, status }]
  url           TEXT    NOT NULL,
  started_at    TEXT,
  finished_at   TEXT,
  fetched_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (user_id, provider, run_id)
);
CREATE INDEX IF NOT EXISTS idx_pipeline_runs_sha ON pipeline_runs(user_id, commit_sha);

-- ---------------------------------------------------------------------------
-- Microsoft Entra ID per workspace (lib/entra): the app registration used to look people up,
-- sign them in with Microsoft and send the welcome email from a Microsoft 365 mailbox.
-- The client secret is AES-256-GCM encrypted with SESSION_SECRET and never returned.
CREATE TABLE IF NOT EXISTS entra_settings (
  owner_user_id   INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  tenant          TEXT    NOT NULL,              -- tenant ID or primary domain as entered
  tenant_id       TEXT,                          -- tenant GUID, learnt from the first token
  client_id       TEXT    NOT NULL,
  secret_enc      TEXT    NOT NULL,
  sender          TEXT    NOT NULL,              -- mailbox the welcome email is sent from
  last_test_at    TEXT,
  last_error      TEXT,
  updated_by      TEXT    NOT NULL,
  updated_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- The Entra identity confirmed for a team member added by work email.
CREATE TABLE IF NOT EXISTS member_entra (
  member_id       INTEGER PRIMARY KEY REFERENCES team_members(id) ON DELETE CASCADE,
  tenant_id       TEXT    NOT NULL,
  object_id       TEXT    NOT NULL,              -- Entra user object id (the id_token "oid")
  email           TEXT    NOT NULL,
  upn             TEXT,
  display_name    TEXT,
  job_title       TEXT,
  department      TEXT,
  user_type       TEXT,                          -- Member | Guest
  account_enabled INTEGER NOT NULL DEFAULT 1,
  verified_at     TEXT    NOT NULL,              -- last directory check
  signed_in_at    TEXT,                          -- last Microsoft sign-in
  welcome_sent_at TEXT,
  welcome_error   TEXT
);
CREATE INDEX IF NOT EXISTS idx_member_entra_oid ON member_entra(tenant_id, object_id);

-- People who sign in with Microsoft (no GitHub account): users.github_id is negative for them.
CREATE TABLE IF NOT EXISTS entra_users (
  user_id         INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  tenant_id       TEXT    NOT NULL,
  object_id       TEXT    NOT NULL,
  UNIQUE (tenant_id, object_id)
);

-- ---------------------------------------------------------------------------
-- Organisations (lib/org.ts): one per workspace (the owner's user id scopes all its data).
-- Plan and status decide limits and whether the organisation can make changes.
CREATE TABLE IF NOT EXISTS organizations (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_user_id   INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  name            TEXT    NOT NULL,
  slug            TEXT    NOT NULL UNIQUE,
  plan            TEXT    NOT NULL DEFAULT 'trial',   -- trial | team | business | enterprise
  status          TEXT    NOT NULL DEFAULT 'active',  -- active | suspended
  trial_ends_at   TEXT,
  requested_plan  TEXT,
  requested_by    TEXT,
  requested_at    TEXT,
  created_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ---------------------------------------------------------------------------
-- Login (lib/auth): session rules and multi-factor authentication.
-- A session counts only once MFA is satisfied: by the identity provider (Microsoft reports MFA in
-- the id_token's amr claim) or by a ReleaseIQ authenticator code / recovery code.
CREATE TABLE IF NOT EXISTS session_state (
  session_id      TEXT    PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  mfa             TEXT    NOT NULL DEFAULT 'pending',   -- pending | provider | totp | recovery
  method          TEXT    NOT NULL,                     -- github | microsoft
  next_path       TEXT,                                 -- where to go after MFA
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  created_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_seen_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  mfa_at          TEXT
);

-- Authenticator app (TOTP, RFC 6238) per person; the secret is encrypted with SESSION_SECRET.
CREATE TABLE IF NOT EXISTS user_mfa (
  user_id         INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  secret_enc      TEXT    NOT NULL,
  confirmed_at    TEXT,                                 -- NULL while being set up
  last_step       INTEGER NOT NULL DEFAULT 0,           -- last accepted 30-second step (no replay)
  created_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- One-time recovery codes (SHA-256 hashes only).
CREATE TABLE IF NOT EXISTS mfa_recovery_codes (
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash       TEXT    NOT NULL,
  used_at         TEXT,
  PRIMARY KEY (user_id, code_hash)
);

-- ---------------------------------------------------------------------------
-- Each organisation's own delivery methodologies (lib/methodology/custom.ts). Every save is a new
-- version (never edited in place), so conformance can be traced to the rules that applied.
CREATE TABLE IF NOT EXISTS custom_methodologies (
  owner_user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  slug            TEXT    NOT NULL,                    -- id in the definition; referenced as custom:<slug>
  version         INTEGER NOT NULL,
  definition      TEXT    NOT NULL,                    -- validated JSON (lib/methodology/schema.ts)
  source          TEXT    NOT NULL DEFAULT 'builder',  -- builder | import | template:<id> | repository
  note            TEXT,
  created_by      TEXT    NOT NULL,
  created_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  archived_at     TEXT,
  PRIMARY KEY (owner_user_id, slug, version)
);

-- ---------------------------------------------------------------------------
-- "Request a demo" from the public home page (lib/demoRequests.ts). Not tied to a workspace: the
-- people who run the platform (PLATFORM_ADMINS) see and follow these up in the platform console.
CREATE TABLE IF NOT EXISTS demo_requests (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  name            TEXT    NOT NULL,
  email           TEXT    NOT NULL,
  company         TEXT    NOT NULL,
  role            TEXT,
  team_size       TEXT,
  interests       TEXT    NOT NULL DEFAULT '[]',       -- JSON array of topics
  message         TEXT,
  source          TEXT,                                -- which button they used
  status          TEXT    NOT NULL DEFAULT 'new',      -- new | contacted | closed
  handled_by      TEXT,
  handled_at      TEXT,
  created_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_demo_requests_email ON demo_requests(email, created_at);

-- ---------------------------------------------------------------------------
-- Wrong MFA codes per person (lib/auth/sessions.ts). Each login attempt allows 5 wrong codes; this
-- also locks the account for a while after 10 wrong codes across attempts, browsers and IPs.
CREATE TABLE IF NOT EXISTS auth_failures (
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  at              TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_auth_failures_user ON auth_failures(user_id, at);

-- ---------------------------------------------------------------------------
-- Monitoring (lib/monitoring). Errors from the server and from browsers, grouped by fingerprint so
-- one bug is one row however often it happens. Messages and stacks are scrubbed of tokens and
-- email addresses before they are stored.
CREATE TABLE IF NOT EXISTS error_groups (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  fingerprint     TEXT    NOT NULL UNIQUE,
  source          TEXT    NOT NULL,                     -- server | client
  message         TEXT    NOT NULL,
  route           TEXT,
  sample_stack    TEXT,
  count           INTEGER NOT NULL DEFAULT 0,
  first_seen_at   TEXT    NOT NULL,
  last_seen_at    TEXT    NOT NULL,
  resolved_at     TEXT,                                 -- set by a platform admin; cleared if it happens again
  resolved_by     TEXT
);
CREATE INDEX IF NOT EXISTS idx_error_groups_seen ON error_groups(last_seen_at DESC);

-- Recent occurrences (timestamps only), for spike detection. Pruned to 24 hours.
CREATE TABLE IF NOT EXISTS error_hits (
  group_id        INTEGER NOT NULL REFERENCES error_groups(id) ON DELETE CASCADE,
  at              TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_error_hits_at ON error_hits(at);

-- Health checks and alert throttling: one row per check / alert key.
CREATE TABLE IF NOT EXISTS monitor_state (
  key             TEXT    PRIMARY KEY,
  state           TEXT    NOT NULL,                     -- ok | failing (checks) or sent (alerts)
  detail          TEXT,
  changed_at      TEXT    NOT NULL,
  alerted_at      TEXT
);
-- Acceptance of the Terms of Service / Privacy Policy / DPA (lib/legal.ts), per workspace and
-- version. The organisation's owner accepts at sign-up, and again when a new version is published.
CREATE TABLE IF NOT EXISTS legal_acceptances (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,   -- the workspace (owner)
  actor           TEXT    NOT NULL,                                          -- who clicked accept
  version         TEXT    NOT NULL,
  accepted_at     TEXT    NOT NULL,
  ip              TEXT
);
CREATE INDEX IF NOT EXISTS idx_legal_acceptances_user ON legal_acceptances(user_id, version);
-- Billing with Stripe (lib/billing). One row per organisation once it has a Stripe customer.
-- The plan comes from the subscription's price; status mirrors Stripe's subscription status.
-- status 'manual' = ReleaseIQ set the plan by hand (invoice), so Stripe no longer governs it.
CREATE TABLE IF NOT EXISTS org_billing (
  org_id               INTEGER PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  customer_id          TEXT    NOT NULL UNIQUE,
  subscription_id      TEXT,
  price_id             TEXT,
  plan                 TEXT,                    -- team | business, from the price
  interval             TEXT,                    -- month | year
  status               TEXT,                    -- active | trialing | past_due | unpaid | canceled | incomplete | incomplete_expired | manual
  current_period_end   TEXT,
  cancel_at_period_end INTEGER NOT NULL DEFAULT 0,
  updated_at           TEXT    NOT NULL
);

-- Stripe webhook events already handled (Stripe can deliver the same event more than once).
CREATE TABLE IF NOT EXISTS stripe_events (
  id              TEXT    PRIMARY KEY,
  type            TEXT    NOT NULL,
  org_id          INTEGER,
  outcome         TEXT,
  received_at     TEXT    NOT NULL
);

-- Organisation deletion (lib/privacy): requested by the owner or ReleaseIQ, carried out after a grace period.
CREATE TABLE IF NOT EXISTS org_deletions (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id          INTEGER NOT NULL,          -- no foreign key: the record outlives the organisation
  owner_user_id   INTEGER NOT NULL,
  org_name        TEXT    NOT NULL,
  requested_by    TEXT,                      -- cleared once the deletion is done
  requested_at    TEXT    NOT NULL,
  delete_after    TEXT    NOT NULL,
  cancelled_by    TEXT,
  cancelled_at    TEXT,
  completed_at    TEXT,
  result          TEXT                       -- JSON: rows deleted, audit events erased, warnings
);
CREATE INDEX IF NOT EXISTS idx_org_deletions_pending ON org_deletions(delete_after) WHERE cancelled_at IS NULL AND completed_at IS NULL;

-- Audit events erased when an organisation is deleted. Only the chain links are kept (no content), so
-- the hash chain still verifies; each batch is sealed by a digest in the organisation.deleted event.
CREATE TABLE IF NOT EXISTS audit_erasures (
  event_id        INTEGER PRIMARY KEY,       -- the erased audit_events.id
  prev_hash       TEXT    NOT NULL,
  hash            TEXT    NOT NULL,
  deletion_id     INTEGER NOT NULL
);

-- Test results and coverage uploaded from CI (lib/testresults). One row per repository, commit, suite and kind;
-- a new upload for the same suite and commit replaces the old one. They feed the engine (engine 1.4.0).
CREATE TABLE IF NOT EXISTS test_reports (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,   -- the workspace
  repository_id   INTEGER NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  commit_sha      TEXT    NOT NULL,          -- lower-case, full
  suite           TEXT    NOT NULL,          -- e.g. unit, integration, e2e
  kind            TEXT    NOT NULL,          -- tests | coverage
  format          TEXT    NOT NULL,          -- junit | cobertura | jacoco | lcov | istanbul
  tests           INTEGER,
  failed          INTEGER,
  skipped         INTEGER,
  duration_ms     INTEGER,
  lines_covered   INTEGER,
  lines_total     INTEGER,
  branches_covered INTEGER,
  branches_total  INTEGER,
  failing         TEXT    NOT NULL DEFAULT '[]',  -- JSON: first failures [{ name, classname, message }]
  run_url         TEXT,
  token_id        INTEGER,
  received_at     TEXT    NOT NULL,
  UNIQUE (repository_id, commit_sha, suite, kind)
);
CREATE INDEX IF NOT EXISTS idx_test_reports_sha ON test_reports(repository_id, commit_sha);

-- Upload tokens for CI (lib/testresults). Only a SHA-256 of the token is stored; the token is shown once.
CREATE TABLE IF NOT EXISTS upload_tokens (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,   -- the workspace
  name            TEXT    NOT NULL,
  token_hash      TEXT    NOT NULL UNIQUE,
  hint            TEXT    NOT NULL,          -- last 4 characters, to tell tokens apart
  created_by      TEXT    NOT NULL,
  created_at      TEXT    NOT NULL,
  last_used_at    TEXT,
  revoked_at      TEXT,
  revoked_by      TEXT
);

-- AI analysis (lib/assistant): every brief and question sent to Claude, with what came back and the tokens used.
-- A brief is reused while the assessment's input_hash and the model are unchanged; the daily limit counts these rows.
CREATE TABLE IF NOT EXISTS ai_requests (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,  -- the workspace
  kind            TEXT    NOT NULL,          -- brief | question
  subject         TEXT    NOT NULL,          -- release/PR slug (live-12, pr-3-45)
  input_hash      TEXT    NOT NULL,          -- the assessment it was about
  model           TEXT    NOT NULL,
  question        TEXT,
  content         TEXT    NOT NULL,          -- JSON answer, citations already checked
  input_tokens    INTEGER NOT NULL DEFAULT 0,
  output_tokens   INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0,
  actor           TEXT    NOT NULL,
  created_at      TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ai_requests_subject ON ai_requests(user_id, subject, kind, created_at);

-- Deployment protection (lib/deployments): GitHub environments can wait for ReleaseIQ before deploying, through
-- the GitHub App's custom deployment protection rule. One settings row per workspace; off until an admin turns it on.
CREATE TABLE IF NOT EXISTS deployment_protection (
  user_id         INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,   -- the workspace
  enabled         INTEGER NOT NULL DEFAULT 0,
  environments    TEXT    NOT NULL DEFAULT '[]',   -- JSON: environment names ReleaseIQ decides for (empty = all)
  unknown_changes TEXT    NOT NULL DEFAULT 'reject', -- reject | approve: a commit ReleaseIQ can't match to a change
  max_wait_hours  INTEGER NOT NULL DEFAULT 24,      -- then the deployment is rejected
  updated_by      TEXT,
  updated_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Every deployment GitHub asked ReleaseIQ about, and what ReleaseIQ answered.
CREATE TABLE IF NOT EXISTS deployment_reviews (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,   -- the workspace
  repository_id   INTEGER NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  installation_id INTEGER NOT NULL,
  environment     TEXT    NOT NULL,
  deployment_id   INTEGER,
  sha             TEXT,
  ref             TEXT,
  run_id          INTEGER NOT NULL,          -- the workflow run waiting on the rule
  callback_url    TEXT    NOT NULL,
  status          TEXT    NOT NULL DEFAULT 'waiting', -- waiting | approved | rejected | closed
  subject_type    TEXT,                      -- release | pr: the change it was matched to
  subject_ref     INTEGER,
  subject_label   TEXT,
  reason          TEXT,                      -- latest explanation (also the comment sent to GitHub)
  requested_at    TEXT    NOT NULL,
  decided_at      TEXT,
  expires_at      TEXT    NOT NULL,
  response_error  TEXT,
  attempts        INTEGER NOT NULL DEFAULT 0,
  UNIQUE (run_id, environment)
);
CREATE INDEX IF NOT EXISTS idx_deployment_reviews_status ON deployment_reviews(user_id, status);

-- The organisation's own AI provider and key (Organisation → AI analysis). One per workspace.
-- Release Steward has no key of its own for customers; the key is encrypted with SESSION_SECRET and never returned.
CREATE TABLE IF NOT EXISTS ai_providers (
  user_id      INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,  -- the workspace
  provider     TEXT    NOT NULL,          -- anthropic | openai | azure
  model        TEXT    NOT NULL,          -- model name, or the Azure deployment name
  endpoint     TEXT,                      -- Azure OpenAI only
  key_enc      TEXT    NOT NULL,
  key_hint     TEXT    NOT NULL,          -- last four characters, to show which key is saved
  daily_limit  INTEGER NOT NULL,
  updated_by   TEXT    NOT NULL,
  updated_at   TEXT    NOT NULL
);

-- Renewing a person's GitHub login (lib/github/userToken.ts). GitHub App logins expire after 8 hours;
-- the refresh token is encrypted with SESSION_SECRET, works once and is replaced on every renewal.
CREATE TABLE IF NOT EXISTS github_token_renewals (
  user_id             INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  refresh_token_enc   TEXT    NOT NULL,
  access_expires_at   TEXT    NOT NULL,
  refresh_expires_at  TEXT,
  refused_at          TEXT,               -- GitHub refused the refresh token: only a new login helps
  updated_at          TEXT    NOT NULL
);

-- Repositories whose last sync failed (lib/live/syncHealth.ts). Removed when a sync works again.
CREATE TABLE IF NOT EXISTS repository_sync_problems (
  repository_id   INTEGER PRIMARY KEY REFERENCES repositories(id) ON DELETE CASCADE,
  kind            TEXT    NOT NULL,       -- access (only the customer can fix it) | error
  error           TEXT    NOT NULL,
  since           TEXT    NOT NULL,       -- first failure in a row
  last_failed_at  TEXT    NOT NULL,
  failures        INTEGER NOT NULL,       -- failures in a row
  notified_at     TEXT,                   -- the owner was told
  attempted_at    TEXT                    -- an email to the owner failed
);
