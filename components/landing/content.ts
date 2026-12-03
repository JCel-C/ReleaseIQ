import type { IconName } from "@/components/ui/Icon";

/** Home page content: who ReleaseIQ is for, the four pillars, and what it connects to. */

export type PillarId = "governance" | "risk" | "compliance" | "audit";
export type RoleId = "cio" | "cto" | "ciso" | "cro";
export type IntegrationId = "azure-devops" | "jira" | "github" | "aws" | "servicenow" | "entra";

export const ROLES: { id: RoleId; title: string; focus: string; icon: IconName; pitch: string; gets: string[]; pillars: PillarId[]; demo: { href: string; label: string }; demoRole: string }[] = [
  {
    id: "cio", title: "CIO", focus: "Visibility & control", icon: "users", demoRole: "CIO",
    pitch: "Every release across every team on one screen: how risky it is, whether it's ready, and who has signed off.",
    gets: ["One release calendar and readiness view for the whole portfolio", "Plain-English risk for every change, not just the big ones", "Stage gates that match how each team delivers"],
    pillars: ["governance", "risk"], demo: { href: "/demo", label: "Open the demo dashboard" },
  },
  {
    id: "cto", title: "CTO", focus: "Delivery & velocity", icon: "rocket", demoRole: "CTO",
    pitch: "Low-risk changes flow straight through; risky ones get the right eyes early. Faster delivery with fewer surprises.",
    gets: ["A risk score on every pull request, in the pull request", "Delivery trends: change size, failure rate and approval time", "Conformance with your own delivery methodology"],
    pillars: ["risk", "compliance"], demo: { href: "/analytics", label: "See delivery analytics" },
  },
  {
    id: "ciso", title: "CISO", focus: "Security & compliance", icon: "shield", demoRole: "CISO",
    pitch: "Security sign-off, vulnerable dependencies and policy breaches are caught before a change reaches production.",
    gets: ["Policies checked automatically on every release", "Security approval required where it matters, recorded against the exact change", "Multi-factor login and Microsoft Entra sign-in for everyone"],
    pillars: ["governance", "compliance"], demo: { href: "/policies", label: "See policies in action" },
  },
  {
    id: "cro", title: "CRO", focus: "Risk & assurance", icon: "target", demoRole: "CRO",
    pitch: "Operational risk and the cost of failure for every change, with the evidence your auditors and regulator ask for.",
    gets: ["Blast radius and cost of downtime for each release", "A tamper-evident audit log that can't be edited", "CAB packet and evidence pack generated for every release"],
    pillars: ["risk", "audit"], demo: { href: "/audit", label: "See the audit log" },
  },
];

export const PILLARS: { id: PillarId; title: string; icon: IconName; headline: string; points: string[]; integrations: IntegrationId[]; demo: { href: string; label: string } }[] = [
  {
    id: "governance", title: "Governance", icon: "shield", headline: "Policies, approvals and stage gates",
    points: ["Release policies checked automatically, with the reason for every pass or fail", "The right people approve: Security, DBA, SRE, CAB", "Approvals tied to the exact change, so a new commit needs a new sign-off"],
    integrations: ["github", "azure-devops", "entra"], demo: { href: "/approvals", label: "See approvals" },
  },
  {
    id: "risk", title: "Risk", icon: "chart", headline: "A risk score you can explain",
    points: ["Every pull request and release scored 0 to 100", "A plain-English reason for every point, and the same inputs always give the same score", "Blast radius, similar past releases and the cost of downtime"],
    integrations: ["github", "aws", "azure-devops"], demo: { href: "/releases", label: "See scored releases" },
  },
  {
    id: "compliance", title: "Compliance", icon: "layers", headline: "Your methodology, checked on every change",
    points: ["Scrum, Kanban, DevOps, SAFe, Waterfall, or your own, imported as YAML", "Work items traced from Jira and Azure DevOps to every change", "Pipelines must pass before a release can go"],
    integrations: ["jira", "azure-devops", "github", "aws"], demo: { href: "/methodologies", label: "See methodologies" },
  },
  {
    id: "audit", title: "Audit", icon: "file", headline: "Evidence, ready before anyone asks",
    points: ["A hash-chained audit log of every decision", "CAB packet, executive brief and email for every release", "An evidence pack ZIP with a SHA-256 manifest"],
    integrations: ["github", "entra", "servicenow"], demo: { href: "/audit", label: "See the audit log" },
  },
];

export const INTEGRATIONS: { id: IntegrationId; name: string; short: string; icon: IconName; reads: string; soon?: boolean }[] = [
  { id: "azure-devops", name: "Azure DevOps", short: "Azure DevOps", icon: "rocket", reads: "Work items and their parents, and Azure Pipelines runs" },
  { id: "jira", name: "Jira", short: "Jira", icon: "flag", reads: "Issues, epics and their status, linked from branch names, titles and commits" },
  { id: "github", name: "GitHub", short: "GitHub", icon: "git", reads: "Pull requests, releases, commits, Actions runs and deployments, in real time" },
  { id: "aws", name: "AWS", short: "AWS", icon: "server", reads: "CodePipeline, CodeBuild and CodeDeploy runs matched to each change" },
  { id: "servicenow", name: "ServiceNow", short: "ServiceNow", icon: "clock", reads: "Change requests, opened and updated from ReleaseIQ", soon: true },
  { id: "entra", name: "Microsoft Entra", short: "Entra ID", icon: "users", reads: "Sign-in, identity checks for new team members, and welcome emails" },
];
