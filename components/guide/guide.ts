/**
 * The Release Steward user guide (public page /resources/user-guide, linked from Help).
 * Task-by-task chapters for everyone who uses Release Steward. Keep it in line with the screens,
 * components/help/faq.ts and the docs. Plain English, sentence case.
 * Text uses the same markdown subset as the FAQ: paragraphs, "- " bullets, "1. " steps, **bold**,
 * `code`, [link](/path). Links to app screens show as bold text on the public site.
 */

export type GuideIcon = "rocket" | "target" | "shield" | "history" | "file" | "server" | "bell" | "flag" | "layers" | "zap" | "users" | "sparkles" | "chart" | "calendar" | "git" | "database" | "settings" | "help" | "home" | "check";

export type Role = "owner" | "admin" | "approver" | "engineer" | "auditor";

export const ROLES: { id: Role; title: string; text: string }[] = [
  { id: "owner", title: "Owner", text: "You started the trial and run the organisation" },
  { id: "admin", title: "Admin", text: "You connect repositories, set policies and manage the team" },
  { id: "approver", title: "Approver", text: "You sign off changes for a role, such as Security or CAB" },
  { id: "engineer", title: "Engineer", text: "You open pull requests and ship releases" },
  { id: "auditor", title: "Leader or auditor", text: "You need the overview and the evidence" },
];

export interface GuideSection {
  id: string;
  title: string;
  text: string;
}

export interface GuideChapter {
  id: string;
  title: string;
  icon: GuideIcon;
  /** One line under the chapter title. */
  summary: string;
  /** Who mostly needs this chapter. */
  for: Role[];
  sections: GuideSection[];
}

/** Where each role should start: chapter ids in reading order. */
export const PATHS: Record<Role, string[]> = {
  owner: ["basics", "start", "team", "policies", "organisation"],
  admin: ["basics", "start", "team", "policies", "connectors", "methodologies"],
  approver: ["basics", "login", "review", "approve"],
  engineer: ["basics", "login", "review", "connectors"],
  auditor: ["basics", "overview", "review", "audit"],
};

export const GUIDE: GuideChapter[] = [
  {
    id: "basics",
    title: "How Release Steward works",
    icon: "sparkles",
    summary: "The ideas behind every screen, in five minutes.",
    for: ["owner", "admin", "approver", "engineer", "auditor"],
    sections: [
      {
        id: "what",
        title: "What it does",
        text: "Release Steward reads your GitHub repositories and checks every pull request and release before it ships. For each change it:\n\n1. Works out a **risk score** and explains every point of it\n2. Checks the change against your **policies**\n3. Asks the right people for **approval**\n4. Produces **documents** for your change board and your auditors\n5. Records everything in an **audit log** that can't be changed\n\nIt only reads your code. It never changes it, and the only thing it can do on GitHub is approve or reject a deployment you've asked it to guard.",
      },
      {
        id: "terms",
        title: "Words you'll see",
        text: "- **Change**: a pull request or a release. Releases are made of the pull requests merged since the previous release\n- **Risk score**: 0 to 100. **Low** is under 30, **Medium** 30 to 54, **High** 55 to 74 and **Critical** 75 and above\n- **Confidence**: how much evidence the score is based on, from 5 to 100. Small changes and PRs without descriptions give less to go on\n- **Recommendation**: **Approve**, **Approve with conditions**, **Delay** or **Block**\n- **Policy gate**: the result of your policies for one change: **Compliant**, **Needs action** or **Blocked**\n- **Approval**: a sign-off from someone who holds a role, such as Engineering lead or Security\n- **Conformance**: how closely a change follows the delivery methodology its repository uses, such as Scrum or Waterfall. It sits next to the risk score and never changes it\n- **Cost of failure**: what an outage caused by this change could cost, across everything that depends on it\n- **Steward**: the name of Release Steward's reviewer and assistant",
      },
      {
        id: "trust",
        title: "Why you can rely on the scores",
        text: "The same change always gets the same score. Every assessment stores a fingerprint of its inputs, so anyone can check later exactly what was scored and why. A score only changes when the change does: new commits, an edited description, new labels, new test results.\n\nApprovals are tied to the exact version that was approved. If someone pushes new commits after an approval, the approval is marked **superseded** and a new one is requested, so nobody can approve one version and ship another.\n\nThe optional AI analysis explains and advises, but never feeds into scores, policies or approvals.",
      },
    ],
  },
  {
    id: "start",
    title: "Getting started",
    icon: "rocket",
    summary: "From sign-up to your first scored release, in about ten minutes.",
    for: ["owner", "admin"],
    sections: [
      {
        id: "signup",
        title: "1. Start your free trial",
        text: "1. Open [Pricing](/pricing) or the home page and choose **Start free trial**, or go to `/signup`\n2. Choose **Continue with GitHub** and sign in with the GitHub account that can see your code\n3. Set up multi-factor authentication: scan the QR code with an authenticator app and enter the 6-digit code (see [Logging in and security](#login))\n4. Enter your **Organisation name**, accept the Terms of Service, Data Processing Agreement and Privacy Policy, and continue\n\nYou're now the **owner**. The trial lasts 14 days with everything included and no card needed.",
      },
      {
        id: "connect",
        title: "2. Connect your repositories",
        text: "1. Open [Connect repository](/connect) and choose **Add the GitHub App**\n2. On GitHub, pick the organisation and the repositories Release Steward may read. It only gets read access\n3. Back in Release Steward, tick the repositories to connect\n\nRelease Steward imports their pull requests, commits and releases and scores them. From then on, new changes are scored within seconds, and a background sync every few minutes catches anything missed. **Sync now** runs it straight away.\n\nIf your GitHub organisation only lets owners install apps, GitHub sends them a request to approve first. To add or remove repositories later, use **Manage on GitHub** on the same page.",
      },
      {
        id: "first",
        title: "3. Look at your first scores",
        text: "Open [Releases](/releases) to see your releases and open pull requests with their risk, recommendation and policy gate. Choose one to open **Release Details**, which explains everything about that change (see [Reviewing a change](#review)).\n\nDraft pull requests aren't scored until they're marked **Ready for review**.",
      },
      {
        id: "next",
        title: "4. Bring in your team and set the rules",
        text: "- Add your colleagues and give them roles on [Team](/team) (see [Your team](#team)). Until you add anyone, you hold every role yourself\n- Check your [Policies](/policies): the defaults are sensible, but your controls may need a stricter change window or a block on self-approval (see [Policies](#policies))\n- Optionally connect Jira or Azure DevOps, your CI/CD pipelines and test results on [Connectors](/connectors) (see [Connectors](#connectors))\n- Choose how each repository works (Scrum, Kanban, Waterfall and so on) on [Services](/services) (see [Methodologies](#methodologies))",
      },
      {
        id: "demo",
        title: "Trying it first",
        text: "Anyone can explore the [live demo](/resources/demo) without signing up. It uses sample data for a fictional bank, Contoso Bank, and shows a blue **Demo data** banner. Once you've connected a repository, your own data replaces it.",
      },
    ],
  },
  {
    id: "login",
    title: "Logging in and security",
    icon: "shield",
    summary: "How everyone signs in, and what to do when something goes wrong.",
    for: ["owner", "admin", "approver", "engineer", "auditor"],
    sections: [
      {
        id: "signin",
        title: "Logging in",
        text: "Open Release Steward and choose **Please log in**, or go to [Sign in](/signin).\n\n- **Continue with Microsoft** if your organisation added you by work email\n- **Continue with GitHub** if you were added by GitHub username or you connect repositories\n\nEvery login is confirmed with multi-factor authentication. If your Microsoft login already asked for it, you go straight in. Otherwise Release Steward asks for the 6-digit code from your authenticator app.",
      },
      {
        id: "mfa",
        title: "Setting up your authenticator app",
        text: "The first time, Release Steward shows a QR code.\n\n1. Scan it with Microsoft Authenticator, Google Authenticator, Authy or 1Password\n2. Enter the 6-digit code the app shows\n3. Save the 10 **recovery codes** somewhere safe. Each one lets you in once if you lose your phone",
      },
      {
        id: "sessions",
        title: "When you're logged out",
        text: "For security, sessions end when you close the browser, after 30 minutes without activity, and 12 hours after you logged in. Log in again to carry on: nothing is lost.\n\nFive wrong codes end a login attempt, and ten wrong codes within 15 minutes pause your account for 15 minutes.",
      },
      {
        id: "lost",
        title: "If you lose your phone",
        text: "On the code screen, choose **Lost your phone? Use a recovery code**. If you have none left, ask an admin to use **Reset MFA** on your row on the [Team](/team) page. The owner asks Release Steward support. You'll set up a new authenticator at your next login.",
      },
      {
        id: "other-account",
        title: "Using a different GitHub account",
        text: "Log out, choose **Continue with GitHub**, and pick **Use a different account** on GitHub's screen. Logging out of Release Steward doesn't log you out of GitHub.",
      },
    ],
  },
  {
    id: "around",
    title: "Finding your way around",
    icon: "home",
    summary: "The sidebar, the top bar and the notification bell.",
    for: ["owner", "admin", "approver", "engineer", "auditor"],
    sections: [
      {
        id: "sidebar",
        title: "The sidebar",
        text: "- **Dashboard**: what needs attention today, recent releases and the risk trend\n- **Releases**: every release and open pull request with its score\n- **Release readiness**: whether a sprint, fix version or iteration is ready to ship\n- **AI Analysis** and **Analytics**: deeper analysis and trends\n- **Policies**, **Approvals**, **Audit log**, **Methodologies** and **Team**: governance\n- **Connect repository**, **Services** and **Connectors**: what Release Steward reads from\n- **Organisation**: your plan, billing, data and organisation-wide settings\n\nSome screens and buttons only appear for admins.",
      },
      {
        id: "repos",
        title: "Looking at only some repositories",
        text: "Once two or more repositories are connected, a **repositories** button appears next to the logo. Tick the repositories you want (or **Only** for just one) and choose **Show**. Most screens then show only those. Your browser remembers the choice; **Reset to all** shows everything again.",
      },
      {
        id: "bell",
        title: "Notifications",
        text: "The bell lists what **needs your attention**: changes waiting for your approval, changes blocked by policy and repositories whose sync is failing. It also shows **recent activity** from the last 14 days. **Mark all as read** clears the count, but things that need attention stay listed until they're resolved.\n\nThe number next to **Approvals** in the sidebar counts every request waiting for your roles.",
      },
      {
        id: "live",
        title: "Live updates",
        text: "Screens refresh on their own when a change is scored, approved or synced, so there's no need to reload.",
      },
    ],
  },
  {
    id: "review",
    title: "Reviewing a change",
    icon: "target",
    summary: "Reading Release Details: the score, the gate and everything behind them.",
    for: ["approver", "engineer", "auditor", "admin"],
    sections: [
      {
        id: "open",
        title: "Opening a change",
        text: "Open [Releases](/releases) and choose a release or pull request. You can also get there from the Dashboard, Approvals, the notification bell or Release readiness. Release Details reads from top to bottom.",
      },
      {
        id: "score",
        title: "Score, confidence and recommendation",
        text: "At the top you'll see the risk score and level, the confidence, and the recommendation. The recommendation follows fixed rules, in this order:\n\n1. **Block** if risk is 80 or more, if a change is both destructive and breaking, or if rollback and business impact are both 75 or more\n2. **Delay** if risk is 55 or more and it was published Friday to Sunday or out of hours, if it contains two or more reverts, or if its tests are failing\n3. **Approve with conditions** if risk is 35 or more, confidence is under 50, or rollback or blast radius is 50 or more\n4. **Approve** otherwise",
      },
      {
        id: "factors",
        title: "Why the score is what it is",
        text: "**Risk contributors** lists every point with the evidence behind it. The main drivers are:\n\n- **What changed**: database migrations, payments, authentication, infrastructure, API contracts and other sensitive areas\n- **Size**: the number of commits and pull requests\n- **Breaking or destructive changes**, reverts and hotfixes\n- **Process**: commits without a pull request, very quick merges, missing descriptions\n- **Timing**: weekends, or outside working hours\n- **Test results**: failing tests and low coverage, when your pipeline uploads them\n\n**What lowers the risk** lists the mitigations it found, such as feature flags, test changes and small batches.",
      },
      {
        id: "gate",
        title: "Policy gate and approvals",
        text: "This card shows each policy's result and every approval the change needs, with who has signed off and who is still to decide. A **Blocked** gate stops the change, however low its risk. **Needs action** usually means approvals are outstanding.",
      },
      {
        id: "before",
        title: "Before deploying and rollback",
        text: "**Before deploying** lists the conditions that come from what changed. For example, a database migration adds \"Verify the down-migration in staging\". **Rollback** says how hard the change would be to undo, and **Deployment strategy** suggests how to roll it out.",
      },
      {
        id: "context",
        title: "Context around the change",
        text: "- **Cost of failure**: what an outage could cost, expected and worst case, with every assumption listed\n- **Similar past releases**: earlier releases with the same shape, and whether they needed a hotfix or caused an incident\n- **Delivery methodology**: conformance with the repository's methodology and its stage gates\n- **Linked work**: the epics, stories, tasks and bugs it delivers, from Jira or Azure DevOps keys such as `PAY-123` or `AB#123`\n- **Pipelines**: the CI/CD runs for its commits and the environments it reached\n- **Tests**: test results and coverage uploaded from your pipeline\n\nCards only appear when there's something to show.",
      },
      {
        id: "ai",
        title: "Asking Steward (AI analysis)",
        text: "If your organisation has turned AI analysis on, choose **Write an AI brief**. Steward, using your organisation's AI provider, reads everything Release Steward knows about the change and writes:\n\n- a headline and the main risks\n- recommendations for before merge, before deploy and after deploy\n- questions for the reviewer\n- what the record doesn't show\n\nYou can also ask your own questions. Every statement cites the evidence it relies on, such as **F1** for a risk factor or **P1** for a pipeline run. Treat it like a colleague's notes: useful, but check it. It never changes the score, the gate or the approvals.",
      },
    ],
  },
  {
    id: "approve",
    title: "Approving changes",
    icon: "check",
    summary: "For everyone who signs off: what to check, and how.",
    for: ["approver"],
    sections: [
      {
        id: "where",
        title: "Finding what's waiting for you",
        text: "Open [Approvals](/approvals) for every request waiting for your roles, or use the bell. Each request names the role it needs, such as **Engineering lead**, **Security**, **API owner** or **Change Advisory Board**.",
      },
      {
        id: "decide",
        title: "Making a decision",
        text: "1. Open the change and read the score, the risk contributors and **Before deploying**\n2. Check the policy gate and what other approvers have said\n3. Choose **Approve** (a comment is optional, for example the conditions you checked) or **Reject** (a reason is required). Both are kept in the audit log\n\nYou only see **Approve** and **Reject** for roles you hold. For the rest you'll see \"Waiting for …\".",
      },
      {
        id: "superseded",
        title: "When an approval disappears",
        text: "If new commits are pushed after you approve, the change is scored again and your approval is marked **superseded**. A new request is raised so you can look at what changed.",
      },
      {
        id: "self",
        title: "Approving your own change",
        text: "You can, but the segregation of duties policy flags it, and the audit log records it as a self-approval. Your organisation can set that policy to block, so a second person must approve.",
      },
    ],
  },
  {
    id: "policies",
    title: "Policies",
    icon: "shield",
    summary: "The rules every change is checked against, and how to tune them.",
    for: ["admin", "owner"],
    sections: [
      {
        id: "modes",
        title: "Block, warn or off",
        text: "On [Policies](/policies), each policy can be set to **block**, **warn** or **off**, and most have a threshold you can adjust. A policy set to **block** that fails makes the gate **Blocked**. A **warn** policy shows its result but doesn't stop the change. Only admins can change policies, and every change is recorded in the audit log.",
      },
      {
        id: "list",
        title: "The policies",
        text: "- **Risk within appetite**: the highest risk score you accept (70 by default)\n- **Engine does not recommend Block or Delay**\n- **Enough evidence to decide**: a minimum confidence (40 by default)\n- **Required approvals complete**\n- **Segregation of duties**: the author doesn't approve their own change\n- **Rollback plan signed off**\n- **Breaking changes need a major version**\n- **Every change peer-reviewed**\n- **Changes documented**\n- **Released inside the change window** (06:00 to 16:00 UTC by default)\n- **Changes linked to work items**: needs Jira or Azure DevOps keys in pull requests\n- **Pipeline passed before release**: needs a connected pipeline\n- **Tests passed in CI**: needs test results uploaded from your pipeline, with an optional minimum coverage",
      },
      {
        id: "presets",
        title: "Policy presets",
        text: "Each delivery methodology has a matching set of policy settings. For example, Waterfall blocks releases outside the change window, and DevOps turns the change window off and caps risk at 60. **Apply policy preset** changes the workspace's policies, which are shared by every repository.",
      },
    ],
  },
  {
    id: "readiness",
    title: "Release readiness",
    icon: "calendar",
    summary: "Is this sprint, fix version or iteration ready to ship?",
    for: ["admin", "approver", "engineer", "auditor"],
    sections: [
      {
        id: "use",
        title: "Using Release readiness",
        text: "Connect Jira or Azure DevOps first (see [Connectors](#connectors)), then open [Release readiness](/readiness). It lists your active, upcoming and recently closed Jira sprints and fix versions and Azure DevOps iterations. Choose one to see every work item in it, the pull requests and releases that carry them, and their risk, policy gate, approvals and tests. **Refresh** fetches the latest items from your tracker.",
      },
      {
        id: "verdict",
        title: "The verdict",
        text: "- **Not ready**: a linked change is blocked by its gate, Release Steward recommends blocking it, its tests fail, or the end date has passed with work still open\n- **At risk**: approvals are pending, a gate needs action, a change is high risk, or work is open with two days or less to go\n- **Ready**: none of the above\n- **Done**: everything is closed",
      },
    ],
  },
  {
    id: "overview",
    title: "Dashboard, analytics and AI analysis",
    icon: "chart",
    summary: "The big picture for leads, managers and auditors.",
    for: ["auditor", "owner", "admin"],
    sections: [
      {
        id: "dashboard",
        title: "Dashboard",
        text: "The [Dashboard](/dashboard) shows what needs attention now, recent releases and decisions, open pull requests and how risk is trending. It's the best place to start the day.",
      },
      {
        id: "analytics",
        title: "Analytics",
        text: "[Analytics](/analytics) shows trends over time: how risk is distributed, average risk by repository, the top risk drivers, and outcomes such as the change failure rate.\n\nRelease Steward works out outcomes itself. A release whose pull requests are reverted by the next release was **rolled back**. One followed by a hotfix within 72 hours was **hotfixed**. One with neither within 7 days was a **success**.",
      },
      {
        id: "analysis",
        title: "AI Analysis",
        text: "[AI Analysis](/analysis) puts one change's full picture on a single page: score, conformance, cost of failure, pipelines and similar releases. When AI analysis is on, it adds Steward's brief and lets you ask questions.",
      },
    ],
  },
  {
    id: "services",
    title: "Services and the cost of failure",
    icon: "server",
    summary: "What you run, what depends on what, and what an outage costs.",
    for: ["admin", "owner", "auditor"],
    sections: [
      {
        id: "inventory",
        title: "The Services page",
        text: "[Services](/services) has one row per connected repository. Each row shows its latest release and decision, open pull requests, average risk over 90 days, change failure rate and sync health. Open a service to see what it depends on and what depends on it.",
      },
      {
        id: "deps",
        title: "Where dependencies come from",
        text: "Release Steward reads them from package manifests (`package.json`, `go.mod`, `requirements.txt`, `pom.xml`), from `catalog-info.yaml` and from services named in pull requests. For the most accurate picture, declare them in a `.releasesteward.yml` file in the repository.",
      },
      {
        id: "costs",
        title: "Setting downtime costs",
        text: "An admin opens a service and enters its cost per hour of downtime. Services without their own cost use a default for their criticality (high, medium or low). Set the defaults and the currency under **Downtime costs and defaults** on the same page.\n\nThe cost of failure on each change uses these figures, the services downstream of it, how long an outage would take to notice and roll back, and how often similar releases failed.",
      },
    ],
  },
  {
    id: "methodologies",
    title: "Methodologies",
    icon: "layers",
    summary: "Check each team against the way it actually works.",
    for: ["admin", "owner"],
    sections: [
      {
        id: "builtin",
        title: "Choosing a methodology",
        text: "Each repository can follow Agile (Scrum), Kanban, TDD, BDD, DevOps / continuous delivery, Trunk-based development, Waterfall / V-model or SAFe. Release Steward checks every change against that methodology's practices and shows a **conformance** score. For example, TDD expects tests with every change, and Waterfall expects sign-off and a planned window.\n\nRelease Steward uses the first of these that it finds:\n\n1. The methodology an admin picks for the service on [Services](/services)\n2. `methodology: scrum` (or another id) in the repository's `.releasesteward.yml`\n3. The workspace default, set on [Policies](/policies)",
      },
      {
        id: "custom",
        title: "Your own methodology",
        text: "On [Methodologies](/methodologies), an admin can describe your organisation's own framework. Build it in the form, start from a built-in with **Use as a template**, or **Import YAML or JSON**.\n\n- **Practices**: checks built from blocks such as batch size, cadence, peer review, tests, traceability, pipelines, environments and your own rules\n- **Stage gates**: for example SIT, then UAT, then CAB, each shown as passed, waiting or blocked on Release Details\n- **Always requires sign-off from**: roles asked to approve every change in repositories that follow it\n\nEvery save publishes a new version. Earlier versions stay available for audit, and Release Details shows which version a change was checked against.",
      },
    ],
  },
  {
    id: "connectors",
    title: "Connectors",
    icon: "database",
    summary: "Bring in work items, pipelines and test results.",
    for: ["admin", "engineer"],
    sections: [
      {
        id: "work",
        title: "Jira and Azure DevOps",
        text: "Release Steward finds work item keys in pull request titles, descriptions, branch names and commit messages. That works without a connector; connecting adds each item's type, title, status and parent epic. An admin opens [Connectors](/connectors) and adds:\n\n- **Jira Cloud**: your site URL, account email and an API token\n- **Jira Data Center**: your Jira URL and a personal access token, with the email left empty\n- **Azure DevOps**: your organisation URL and a personal access token with Work Items (Read)\n\nRelease Steward only reads work items. Tokens are encrypted and never shown again. **Test connection** checks it works.",
      },
      {
        id: "pipelines",
        title: "CI/CD pipelines",
        text: "GitHub Actions and GitHub deployments are always on. On [Connectors](/connectors), an admin can add more:\n\n- **AWS Developer Tools**: CodePipeline, CodeBuild and CodeDeploy, with an access key for a dedicated IAM user and the read-only policy shown on the page\n- **Azure Pipelines**: organisation URL and a token with Build (Read)\n- **Jenkins**: URL, user, API token and the job names\n- **GitLab CI**: URL, a token with `read_api` and the project paths\n\nRuns are matched to each change's commits and shown on the **Pipelines** card. They never make a sync fail.",
      },
      {
        id: "tests",
        title: "Test results and coverage",
        text: "1. An admin creates an upload token on [Connectors](/connectors) and copies the pipeline step shown there\n2. Add the step to your pipeline after the tests run. It uploads JUnit XML results and, if you have it, coverage (Cobertura, JaCoCo, LCOV or Istanbul)\n3. Results appear on the **Tests** card and count towards the score: failing tests delay the change until they pass, low coverage adds a little risk, and passing tests with good coverage lower it\n\nIt works with any CI tool. To make passing tests a rule, switch on **Tests passed in CI** on [Policies](/policies).",
      },
    ],
  },
  {
    id: "deployments",
    title: "Holding deployments until approved",
    icon: "flag",
    summary: "Let Release Steward approve or reject GitHub Actions deployments.",
    for: ["admin"],
    sections: [
      {
        id: "how",
        title: "How it works",
        text: "Release Steward can be a **deployment protection rule** on a GitHub environment such as Production. When a job deploys there, GitHub waits for Release Steward's answer:\n\n- **Approved** when the change passes its policy gate\n- **Rejected** when the gate is blocked, naming the policies that block it\n- **Waiting** while approvals are still to come. It's decided as soon as the last one is given, or rejected after the longest wait you set (24 hours by default)\n\nRelease Steward doesn't run or start anything. Your pipeline stays where it is.",
      },
      {
        id: "setup",
        title: "Setting it up",
        text: "1. An admin turns on **Deployment protection** on [Organisation](/organisation) and chooses the environments\n2. On GitHub, open the repository's **Settings → Environments**, choose the environment and add Release Steward under **Deployment protection rules**\n\nEvery request and answer appears in the audit log and on the change's Release Details page.",
      },
    ],
  },
  {
    id: "audit",
    title: "Audit log and documents",
    icon: "file",
    summary: "The evidence your change board and auditors ask for.",
    for: ["auditor", "approver", "admin"],
    sections: [
      {
        id: "documents",
        title: "Documents",
        text: "On any release or pull request, **Documents** gives you:\n\n- a **PR comment** to paste into GitHub\n- an **email summary**\n- an **executive brief**\n- a **Change Advisory Board packet**\n- an **audit evidence pack**: a ZIP with a SHA-256 manifest, so anyone can show nothing was changed\n\nAll five are generated from the same stored assessment, so they always agree with each other.",
      },
      {
        id: "log",
        title: "The audit log",
        text: "The [Audit log](/audit) records every action that matters: scores, approvals and rejections, policy and team changes, connector and billing changes, AI requests and deployment decisions, each with who did it and when. Every event is chained to the one before it, so editing or deleting an entry would break the chain. The page shows whether the chain verifies.",
      },
    ],
  },
  {
    id: "team",
    title: "Your team",
    icon: "users",
    summary: "Add people, give them roles and manage access.",
    for: ["owner", "admin"],
    sections: [
      {
        id: "github",
        title: "Adding someone by GitHub username",
        text: "1. Open [Team](/team) and choose **Add a person**\n2. Enter their GitHub username and pick their roles. A person can hold several roles\n3. Tick **Admin** if they should also connect repositories, change policies and manage the team\n4. Send them the Release Steward link. They log in with their own GitHub account",
      },
      {
        id: "entra",
        title: "Adding someone by work email (Microsoft)",
        text: "This suits approvers who don't use GitHub, such as risk, security or CAB members.\n\n1. The first time, set up **Microsoft Entra ID** at the bottom of the [Team](/team) page: an app registration in your tenant with the Microsoft Graph application permissions **User.Read.All** and **Mail.Send** (with admin consent), a client secret, the redirect address shown on the page, and the mailbox welcome emails come from. **Test connection** and **Send a test email** check it\n2. Under **Add a person**, choose **Work email (Microsoft)**, enter their email and pick their roles\n\nRelease Steward checks the account exists and is enabled in your directory, then emails them their role and a **Sign in with Microsoft** link. They can only sign in with that exact Entra account.",
      },
      {
        id: "manage",
        title: "Changing and removing access",
        text: "- Change someone's roles or admin rights on their row\n- **Remove** ends their access straight away\n- **Reset MFA** lets someone set up a new authenticator app, and lifts a login pause\n- **Check in Entra** ends access for a Microsoft account that has been disabled in your directory\n\nYour plan sets how many people you can add. On Team and Business plans, adding or removing people updates your subscription automatically.",
      },
    ],
  },
  {
    id: "organisation",
    title: "Your organisation, plan and data",
    icon: "settings",
    summary: "Plans and billing, AI settings, exporting and deleting your data.",
    for: ["owner", "admin"],
    sections: [
      {
        id: "plans",
        title: "Plans and prices",
        text: "Every organisation starts with a 14-day free trial with everything included. After that you pay **per person, per month**, in US dollars, rand or pounds, on the **Team** or **Business** plan, with **Enterprise** quoted for larger organisations. Pay yearly and month 12 is free. Each plan has a minimum number of people and limits on repositories. The [Pricing](/pricing) page has the prices and a calculator.\n\nA person is anyone in your organisation: the owner plus everyone on the Team page.",
      },
      {
        id: "subscribe",
        title: "Subscribing and managing billing",
        text: "1. An admin opens [Organisation](/organisation)\n2. Under **Plans**, choose the currency and **Monthly** or **Yearly**, then **Subscribe** to Team or Business\n3. Pay in the secure Stripe form that opens on the page. Your plan changes as soon as the payment goes through\n\n**Manage billing** opens Stripe's billing page, where you can switch plans, update the card, download invoices or cancel. Cancelling takes effect at the end of the period you've paid for. For Enterprise, choose **Request Enterprise** and we'll be in touch.",
      },
      {
        id: "trial-end",
        title: "When the trial ends or a payment fails",
        text: "Nothing is deleted. Your organisation becomes read-only: you can still see everything, but you can't make changes and syncing pauses until a plan is in place. If a payment fails, a banner asks you to update your card while Stripe retries, and everything keeps working meanwhile.",
      },
      {
        id: "ai-setting",
        title: "Turning AI analysis on",
        text: "AI analysis uses your organisation's own AI provider, so the usage is billed to your account with that provider. On [Organisation](/organisation) → **AI analysis**:\n\n1. Choose **Anthropic (Claude)**, **OpenAI** or **Microsoft Azure OpenAI**.\n2. Paste the API key, and choose the model. For Azure, enter the deployment name and the endpoint.\n3. Set a daily limit, then choose **Save and test**. The key is only saved if a tiny test call works.\n4. Choose **Turn AI analysis on**.\n\nOnly the record of the change someone asks about is sent to your provider. No source code is sent. The key is encrypted and never shown again, and every request is in the audit log.",
      },
      {
        id: "export",
        title: "Downloading all your data",
        text: "An admin chooses **Download all data** under **Your data** on [Organisation](/organisation). You get a ZIP with every record and the full audit log, plus SHA-256 checksums. Secrets such as access tokens are left out.",
      },
      {
        id: "delete",
        title: "Deleting your organisation",
        text: "The owner chooses **Delete organisation…** on [Organisation](/organisation) and types the organisation's name. For 14 days the organisation is read-only, so you can still download your data, and any admin can cancel. After that, everything is deleted, along with your people's Release Steward accounts and any subscription.",
      },
    ],
  },
  {
    id: "help",
    title: "Getting help",
    icon: "help",
    summary: "Quick fixes, and how to reach us.",
    for: ["owner", "admin", "approver", "engineer", "auditor"],
    sections: [
      {
        id: "quick",
        title: "Quick fixes",
        text: "- **I still see Contoso Bank data**: that's the demo. Connect a repository, or check you're logged in at the right address\n- **My pull request has no score**: drafts aren't scored. Mark it **Ready for review**\n- **I can't approve**: you don't hold the role the request needs. Ask an admin to add it on Team\n- **I can't add a repository or a person**: your plan's limit is reached. See your usage on Organisation\n- **I can't change anything**: the trial has ended or the subscription has lapsed. An admin can choose a plan on Organisation\n- **Too many attempts**: wait 15 minutes, or ask an admin to use **Reset MFA**",
      },
      {
        id: "more",
        title: "More answers",
        text: "The [Help and FAQ](/resources/faq) answers many more questions, and you can search it. In the app, it's under **Help** in the top bar.\n\nFor anything else, email support and tell us your organisation's name. Our [Security page](/legal/security) explains how Release Steward is kept secure and how to report a vulnerability.",
      },
    ],
  },
];
