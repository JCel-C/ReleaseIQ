import type { IconName } from "@/components/ui/Icon";
import type { IntegrationId, PillarId, RoleId } from "./content";

/**
 * Long-form content for the public overview pages (/product/*, /solutions/*, /resources/*).
 * Plain English, sentence case, and only what Release Steward actually does today.
 */

export interface Feature { icon: IconName; title: string; text: string }
export interface Step { title: string; text: string }
export interface QA { q: string; a: string }

export interface PillarOverview {
  id: PillarId;
  eyebrow: string;
  title: string;
  intro: string;
  features: Feature[];
  steps: Step[];
  widgetTitle: string;
  widgetIntro: string;
  faqs: QA[];
  integrations: IntegrationId[];
}

export const PILLAR_PAGES: Record<PillarId, PillarOverview> = {
  governance: {
    id: "governance",
    eyebrow: "Governance",
    title: "Every release meets your rules before it ships",
    intro: "Release Steward checks each pull request and release against your release policies, asks the right people to approve, and holds the release at a gate until everything is in place. No spreadsheets, no chasing sign-offs in chat.",
    features: [
      { icon: "shield", title: "Policies checked automatically", text: "Risk appetite, peer review, documentation, change windows, segregation of duties and more. Each can block, warn or be switched off." },
      { icon: "users", title: "The right approvers, every time", text: "Release Steward asks for the roles a change needs: Engineering lead, Security, DBA, SRE or the Change Advisory Board for the riskiest ones." },
      { icon: "check", title: "Sign-off tied to the exact change", text: "Approvals are linked to the assessment they were given for. A new commit means a new assessment and a fresh sign-off." },
      { icon: "flag", title: "Stage gates that match how you deliver", text: "Define gates per methodology, such as 'Ready for UAT' or 'Ready for production', with the approvals, practices and pipelines each needs." },
      { icon: "block", title: "Segregation of duties", text: "The person who wrote a change can't approve it. Release Steward enforces it and records who decided what." },
      { icon: "bell", title: "Nobody waits in the dark", text: "Approvers see what's waiting for their roles in the bell and on the Approvals screen, across every repository." },
      { icon: "rocket", title: "Deployments wait for the gate", text: "Optionally, GitHub holds a deployment to a protected environment until Release Steward approves it: approved when the gate passes, rejected when it's blocked. Your pipelines stay where they are." },
      { icon: "check", title: "Tests must pass", text: "Test results and coverage uploaded from any CI tool can be required by policy, with a minimum coverage if you want one." },
      { icon: "calendar", title: "Readiness per sprint and fix version", text: "See whether each Jira sprint or fix version, or Azure DevOps iteration, is ready to release: what's blocked, what's waiting for approval, and how many days are left." },
    ],
    steps: [
      { title: "A change is scored", text: "Every pull request and release gets a risk assessment the moment it appears in GitHub." },
      { title: "Policies are checked", text: "Each enabled policy passes, warns or blocks, with the reason in plain English." },
      { title: "Approvals are requested", text: "The roles the change needs are asked to decide, and only people holding those roles can." },
      { title: "The gate opens", text: "When every blocking policy passes and every approval is in, the release is ready. Everything is in the audit log." },
    ],
    widgetTitle: "Try a release gate",
    widgetIntro: "Switch the checks on and off to see when a release is blocked, waiting or ready.",
    faqs: [
      { q: "Can we change the policies?", a: "Yes. Admins set each policy to block, warn or off, and adjust thresholds such as the maximum risk score or the change window. Every change is recorded in the audit log." },
      { q: "Who can approve?", a: "Only people who hold the requested role on your team. Someone can hold several roles, and an admin decides who holds which." },
      { q: "What happens if a change is updated after approval?", a: "The new commit gets a new assessment, so the earlier approval no longer applies to it. That is the point: sign-off belongs to the change that was reviewed." },
      { q: "Can Release Steward stop a deployment?", a: "If you want it to. Add Release Steward as a deployment protection rule on a GitHub environment, such as production, and turn deployment protection on. GitHub then waits for Release Steward before deploying there. That's the only thing Release Steward can do on GitHub, it's off by default, and every answer is in the audit log." },
    ],
    integrations: ["github", "jira", "azure-devops", "entra"],
  },
  risk: {
    id: "risk",
    eyebrow: "Risk",
    title: "A risk score you can explain to anyone",
    intro: "Every pull request and release is scored from 0 to 100, with a plain-English reason for every point. The same inputs always give the same score, so it holds up in a CAB meeting and in an audit.",
    features: [
      { icon: "target", title: "Scored before it ships", text: "Pull requests are scored as they're opened and updated; releases are scored as they're cut. Results appear in the pull request itself." },
      { icon: "file", title: "A reason for every point", text: "Each factor shows how many points it added and why: the files touched, what's missing, and what reduces the risk." },
      { icon: "server", title: "Blast radius", text: "Release Steward maps the services that depend on what changed, so you see who is affected if it goes wrong." },
      { icon: "history", title: "Similar past releases", text: "Release memory finds earlier changes that looked like this one and how they went." },
      { icon: "alert", title: "Cost of failure", text: "Set what an hour of downtime costs per service and Release Steward estimates the exposure of each release." },
      { icon: "check", title: "Deterministic and versioned", text: "No black box: the engine is versioned and every assessment records a hash of its inputs." },
      { icon: "block", title: "Failing tests count", text: "Upload your test results from CI and failing tests add risk and delay the change until they pass." },
      { icon: "target", title: "Coverage counts too", text: "Low coverage adds a little risk; passing tests with good coverage lower the score. JUnit, Cobertura, JaCoCo, LCOV and Istanbul are understood." },
      { icon: "sparkles", title: "AI analysis, if you want it", text: "Optionally, with your own Anthropic, OpenAI or Azure OpenAI key, Steward writes a brief of a change and answers questions about it, citing the evidence. It's advisory: it never changes a score, a policy or an approval." },
    ],
    steps: [
      { title: "Read the change", text: "Files, size, authors, tests, migrations, configuration and dependencies, straight from GitHub, plus test results from your CI." },
      { title: "Weigh the factors", text: "Each risk factor adds points and each mitigation removes them, with the evidence attached." },
      { title: "Recommend", text: "Approve, approve with conditions, delay or block, with a confidence level that says how much evidence there was." },
      { title: "Explain", text: "An executive summary, a technical summary, a rollback plan and the documents for your CAB." },
    ],
    widgetTitle: "See how a score moves",
    widgetIntro: "Pick what's in a change and watch the score and the reasons update. Illustrative weights, not the full engine.",
    faqs: [
      { q: "Is the score generated by AI?", a: "No. The score comes from a deterministic engine: the same inputs always give the same result, and every point is explained. That's what makes it auditable. AI analysis is optional and advisory: it can explain a change, but it never changes the score." },
      { q: "Does the score depend on our methodology?", a: "No. Conformance with your methodology is shown next to the score but never changes it, so scores stay comparable across teams." },
      { q: "What does confidence mean?", a: "How much evidence the engine had. A low-confidence score means some information was missing, and Release Steward says what." },
    ],
    integrations: ["github", "aws", "azure-devops"],
  },
  compliance: {
    id: "compliance",
    eyebrow: "Compliance",
    title: "Your way of delivering, checked on every change",
    intro: "Each repository follows a delivery methodology: one of eight built in, or your own, built in the app or imported as YAML. Release Steward checks every change against its practices and stage gates and shows how well it conforms.",
    features: [
      { icon: "layers", title: "Eight methodologies built in", text: "Scrum, Kanban, TDD, BDD, DevOps, trunk-based development, Waterfall / V-model and SAFe, ready to use." },
      { icon: "settings", title: "Or bring your own", text: "Build your methodology from practice blocks, or import it as YAML or JSON. Every save is a new version, so you can trace which rules applied." },
      { icon: "flag", title: "Work items traced", text: "Jira and Azure DevOps keys in branches, titles and commits are linked to each change, with their epics, features, sprints and fix versions." },
      { icon: "zap", title: "Pipelines must pass", text: "GitHub Actions, Azure Pipelines, AWS CodePipeline, Jenkins and GitLab CI runs are matched to each change." },
      { icon: "chart", title: "Conformance next to risk", text: "A conformance score shows how closely a change followed the methodology, and never changes its risk score." },
      { icon: "users", title: "Approvals the methodology requires", text: "A methodology can require roles to sign off every change, such as Product owner or QA." },
    ],
    steps: [
      { title: "Choose a methodology", text: "Per repository, in a .releasesteward.yml file, or as the workspace default." },
      { title: "Connect your tools", text: "Jira or Azure DevOps for work items, and your CI/CD for pipelines." },
      { title: "Every change is checked", text: "Practices are met, partly met or missed, with the reason for each." },
      { title: "Gates show the stage", text: "See which stage a release has reached and what it's waiting for." },
    ],
    widgetTitle: "Explore the built-in methodologies",
    widgetIntro: "Pick a methodology to see the practices Release Steward checks and the gates it uses. These are the real definitions.",
    faqs: [
      { q: "Can we import our own methodology?", a: "Yes. Write it in YAML or JSON (there's a JSON Schema for your editor) or build it in the app, and Release Steward validates it with clear messages for any field that's wrong." },
      { q: "What if teams work differently?", a: "Each repository can follow a different methodology. Conformance is shown per change, and the risk score stays comparable across all of them." },
      { q: "Does Release Steward change our tickets?", a: "No. It reads work items and their parents from Jira and Azure DevOps, and never writes to them." },
    ],
    integrations: ["jira", "azure-devops", "github", "aws"],
  },
  audit: {
    id: "audit",
    eyebrow: "Audit",
    title: "Evidence, ready before anyone asks for it",
    intro: "Every decision, approval and policy change is written to a tamper-evident audit log, and every release comes with the documents your CAB, auditors and regulator expect. No last-minute evidence hunts.",
    features: [
      { icon: "history", title: "Tamper-evident audit log", text: "Each event is chained to the previous one by a SHA-256 hash. Edit or delete one and the chain visibly breaks from that point." },
      { icon: "file", title: "CAB packet", text: "The change, its risk, the rollback plan, the approvals and the policy results, ready for the Change Advisory Board." },
      { icon: "send", title: "Executive brief and email", text: "A one-page summary for leadership and an email ready to send to stakeholders." },
      { icon: "download", title: "Evidence pack", text: "A ZIP of every document with a SHA-256 manifest, so anyone can check nothing was altered." },
      { icon: "users", title: "Who did what, by name", text: "Every approval and change is recorded under the person who made it, including those who sign in with Microsoft." },
      { icon: "shield", title: "Never edited, never deleted", text: "Audit events are append-only. Release Steward never updates or removes them." },
    ],
    steps: [
      { title: "Something happens", text: "A change is scored, a policy changes, someone approves or rejects." },
      { title: "It's recorded", text: "The event is written with who, what and when, and chained to the one before." },
      { title: "Documents are built", text: "Each release gets its CAB packet, executive brief, email and evidence pack." },
      { title: "Anyone can verify", text: "The audit screen checks the whole chain, and the manifest checks the pack." },
    ],
    widgetTitle: "See why the log can't be quietly edited",
    widgetIntro: "Each event's fingerprint includes the one before it. Change any event and watch every fingerprint after it stop matching. Real SHA-256, computed in your browser.",
    faqs: [
      { q: "Can an admin edit the audit log?", a: "No. Events are only ever added. If anyone altered the database directly, the hash chain would no longer verify, and the audit screen would show where." },
      { q: "What do auditors receive?", a: "The evidence pack: a ZIP with the CAB packet, executive brief, email and assessment, plus a manifest of SHA-256 hashes for every file." },
      { q: "How far back does it go?", a: "To the first event in your workspace. Nothing is removed, so the history stays complete." },
    ],
    integrations: ["github", "entra", "servicenow"],
  },
};

export interface RoleOverview {
  id: RoleId;
  title: string;
  name: string;
  headline: string;
  intro: string;
  challenges: string[];
  questions: QA[];
  metrics: { label: string; text: string }[];
}

export const ROLE_PAGES: Record<RoleId, RoleOverview> = {
  cio: {
    id: "cio",
    title: "For CIOs",
    name: "Chief Information Officer",
    headline: "Visibility and control across every team that ships",
    intro: "You're accountable for every change that reaches production, across dozens of teams that each work differently. Release Steward gives you one view of release risk, readiness and sign-off, without asking teams to change their tools.",
    challenges: ["Release status lives in spreadsheets, chat threads and people's heads", "Each team has its own process, so nothing is comparable", "You find out about risky changes after they've gone wrong"],
    questions: [
      { q: "Which releases this week are risky, and why?", a: "The dashboard and Releases list rank every release by risk, with the top reasons for each in plain English." },
      { q: "Are teams following the process we agreed?", a: "Each repository follows a methodology, and every change shows a conformance score and the stage gate it has reached." },
      { q: "Who signed off, and when?", a: "Every approval is recorded against the exact change, by name, in a tamper-evident audit log." },
      { q: "Will this sprint's release be ready on time?", a: "Release readiness shows each Jira sprint or fix version, or Azure DevOps iteration, as ready, at risk or not ready, with the changes holding it up." },
      { q: "Where is the portfolio improving or slipping?", a: "Analytics shows risk, change size, approval time and failure trends across repositories and over time." },
    ],
    metrics: [
      { label: "Release risk", text: "Average and highest risk across the portfolio" },
      { label: "Readiness", text: "How many releases are blocked, waiting or ready" },
      { label: "Conformance", text: "How closely teams follow their methodology" },
    ],
  },
  cto: {
    id: "cto",
    title: "For CTOs",
    name: "Chief Technology Officer",
    headline: "Ship faster, with fewer surprises",
    intro: "Governance shouldn't slow good engineering down. Release Steward lets low-risk changes flow through and puts the right eyes on risky ones early, in the pull request, where engineers already work.",
    challenges: ["Heavyweight change processes treat every change as high risk", "Reviews miss the risky bits in large changes", "CAB meetings eat engineering time"],
    questions: [
      { q: "Which pull requests need more review?", a: "Every pull request gets a risk score and its reasons as a comment in GitHub, so reviewers know where to look." },
      { q: "Are we getting faster safely?", a: "Analytics tracks change size, approval time and risk over time, so you see speed and safety together." },
      { q: "Can low-risk changes skip the queue?", a: "Yes. Policies and approvals scale with risk: a small, well-tested change needs far less sign-off than a database migration." },
      { q: "Do our pipelines, tests and tickets count?", a: "Pipeline runs, test results and Jira or Azure DevOps work items are matched to every change and can be required by policy. Failing tests also delay a change in its risk score." },
    ],
    metrics: [
      { label: "Change size", text: "Smaller batches, less risk" },
      { label: "Approval time", text: "From ready to the last sign-off" },
      { label: "Pull request risk", text: "Risk caught before merge, not after release" },
    ],
  },
  ciso: {
    id: "ciso",
    title: "For CISOs",
    name: "Chief Information Security Officer",
    headline: "Security and compliance, before production",
    intro: "Security can't review every change by hand. Release Steward flags the changes that touch authentication, secrets, dependencies and infrastructure, requires Security sign-off where it matters, and proves it happened.",
    challenges: ["Security reviews are requested too late, or not at all", "No proof that controls ran on every change", "Access to release tooling isn't tied to your identity provider"],
    questions: [
      { q: "Which changes touch security-sensitive code?", a: "The engine recognises authentication, secrets, cryptography, dependency and infrastructure changes and adds the risk, with the evidence." },
      { q: "Did Security approve this release?", a: "Security sign-off is requested automatically when a change needs it, and recorded against that exact change." },
      { q: "Can an unapproved change still be deployed?", a: "Not to a GitHub environment that uses Release Steward as a deployment protection rule: GitHub waits until the change passes its gate, and rejects it if the gate is blocked." },
      { q: "Can we prove segregation of duties?", a: "Authors can't approve their own changes, and the audit log records who decided what." },
      { q: "How do people sign in?", a: "With Microsoft Entra ID or GitHub, always with multi-factor authentication. Sessions end after 30 minutes idle or 12 hours." },
    ],
    metrics: [
      { label: "Policy breaches", text: "Blocked and warned changes by policy" },
      { label: "Security sign-off", text: "Changes that needed it, and how fast it came" },
      { label: "Access", text: "Who can approve what, from your directory" },
    ],
  },
  cro: {
    id: "cro",
    title: "For CROs",
    name: "Chief Risk Officer",
    headline: "Operational risk you can measure, with evidence",
    intro: "Technology change is one of the largest sources of operational risk. Release Steward quantifies it for every release, in terms the board understands, and keeps the evidence your auditors and regulator ask for.",
    challenges: ["Change risk is judged by gut feel in a meeting", "Evidence is collected after the fact, if at all", "No consistent measure of exposure across releases"],
    questions: [
      { q: "What's our exposure if this release fails?", a: "Release Steward maps the blast radius and estimates the cost of downtime for the services affected." },
      { q: "Is risk within our appetite?", a: "Set the maximum risk score your organisation accepts; releases above it are blocked or flagged by policy." },
      { q: "Can we show the regulator our controls worked?", a: "Every release has a CAB packet and an evidence pack with a SHA-256 manifest, and the audit log can't be quietly edited." },
      { q: "Are we learning from incidents?", a: "Release memory surfaces similar past releases and how they went, so known failure patterns are flagged early." },
    ],
    metrics: [
      { label: "Risk appetite", text: "Releases inside and outside it" },
      { label: "Cost of failure", text: "Estimated exposure per release" },
      { label: "Evidence coverage", text: "Releases with a complete evidence pack" },
    ],
  },
};

export interface IntegrationDetail {
  id: string;
  name: string;
  icon: IconName;
  category: "Source control" | "Work tracking" | "Pipelines" | "Identity" | "Change management";
  reads: string;
  connect: string[];
  soon?: boolean;
}

export const INTEGRATION_DETAILS: IntegrationDetail[] = [
  { id: "github", name: "GitHub", icon: "git", category: "Source control", reads: "Pull requests, releases, commits and reviews, kept up to date in real time by webhook. Also GitHub Actions runs and deployments. Optionally, GitHub environments can wait for Release Steward to approve a deployment.", connect: ["Sign in with GitHub", "Pick the repositories to connect", "Release Steward imports history and adds a webhook"] },
  { id: "jira", name: "Jira", icon: "flag", category: "Work tracking", reads: "Issues and their parents (epics), found from keys like PAY-123 in branch names, pull request titles and commits, plus the sprints and fix versions they belong to for Release readiness.", connect: ["Add your Jira site and an API token", "Test the connection", "Work items are linked after each sync"] },
  { id: "azure-devops", name: "Azure DevOps", icon: "rocket", category: "Work tracking", reads: "Work items and their parent chain (AB#123 or item links), the iterations they're planned in, plus Azure Pipelines runs.", connect: ["Add your organisation and a personal access token", "Test the connection", "Work items and runs are matched after each sync"] },
  { id: "aws", name: "AWS", icon: "server", category: "Pipelines", reads: "CodePipeline executions, CodeBuild builds and CodeDeploy deployments, matched to each change's commits.", connect: ["Create a read-only IAM user or role", "Add the access key and region", "Runs are matched after each sync"] },
  { id: "jenkins", name: "Jenkins", icon: "settings", category: "Pipelines", reads: "Job builds and their results, matched to each change's commits.", connect: ["Add your Jenkins URL, user and API token", "Pick the jobs to watch", "Builds are matched after each sync"] },
  { id: "gitlab", name: "GitLab CI", icon: "zap", category: "Pipelines", reads: "Pipelines and their jobs for a project, matched to each change's commits.", connect: ["Add your GitLab URL, project and a read token", "Test the connection", "Pipelines are matched after each sync"] },
  { id: "test-results", name: "Test results from CI", icon: "check", category: "Pipelines", reads: "JUnit test reports and coverage (Cobertura, JaCoCo, LCOV, Istanbul) uploaded from any CI tool, matched to each change's commits.", connect: ["Create an upload token", "Add the upload step to your pipeline", "Results count from the next run"] },
  { id: "entra", name: "Microsoft Entra ID", icon: "users", category: "Identity", reads: "Sign-in with Microsoft (multi-factor counts), directory checks when you add a team member by work email, and welcome emails from your mailbox.", connect: ["Register an app in your tenant", "Grant User.Read.All and Mail.Send", "Add people by work email"] },
  { id: "servicenow", name: "ServiceNow", icon: "clock", category: "Change management", reads: "Change requests opened and updated from Release Steward, with the CAB packet attached.", connect: ["On the roadmap", "Tell us if you need it: request a demo"], soon: true },
];
