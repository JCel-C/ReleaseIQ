/**
 * Help & FAQ content. Keep answers in line with the docs they summarise
 * (docs/ENGINE.md, docs/DEPLOY.md, docs/MEMORY.md, docs/GRAPH.md, docs/DELIVERY.md)
 * and with lib/governance/policies.ts. Plain English, sentence case.
 * Answers use a small markdown subset: paragraphs, "- " bullets, **bold**, `code`, [link](/path).
 */

export interface Faq {
  id: string;
  q: string;
  a: string;
}

export interface FaqSection {
  id: string;
  title: string;
  icon: "rocket" | "target" | "shield" | "history" | "file" | "server" | "bell" | "flag" | "layers" | "zap";
  items: Faq[];
}

export const FAQ: FaqSection[] = [
  {
    id: "start",
    title: "Getting started",
    icon: "rocket",
    items: [
      {
        id: "what",
        q: "What does Release Steward do?",
        a: "It scores every pull request and release for risk before it ships, checks it against your policies, collects the approvals it needs, and produces audit-ready documents. Every score comes with the evidence behind it, so you can see exactly why a change is risky.",
      },
      {
        id: "demo",
        q: "Why am I seeing Contoso Bank data?",
        a: "That's demo data. You see it until you sign in with GitHub and connect a repository. After that, every screen shows your own releases and pull requests, and the blue **Demo data** banner disappears.\n\nIf the pill in the top bar still says **Demo** after you've signed in, you probably signed in on `localhost`. Use the public URL instead.",
      },
      {
        id: "connect",
        q: "How do I connect a repository?",
        a: "Open [Connect repository](/connect) and choose **Add the GitHub App**. GitHub asks which organisation and which repositories Release Steward may read; it only gets read access. Back in Release Steward, pick the repositories to connect. Release Steward imports their pull requests, commits and releases, scores them, and scores new changes as they happen. If your GitHub organisation only lets owners install apps, GitHub sends them a request to approve.",
      },
      {
        id: "github-app-access",
        q: "What can Release Steward see on GitHub?",
        a: "Only the repositories your GitHub organisation chose when it installed the Release Steward GitHub App, with read-only access to code, pull requests and Actions runs. The only thing it can do on GitHub is approve or reject a deployment that waits for it, and only in environments where you add Release Steward as a protection rule (see [deployment protection](/help#pipelines-deployments)). Its tokens belong to your organisation and expire after an hour. To change the repositories or remove the app, use **Manage on GitHub** on the [Connect repository](/connect) page.",
      },
      {
        id: "pick-repos",
        q: "Can I look at only some of my repositories?",
        a: "Yes. Use the **repositories** button next to the logo in the top bar: tick one or more repositories (or **Only** to pick just one) and choose **Show**. The dashboard, releases, AI analysis, analytics, approvals, services, methodologies and audit log then show only those; the audit log also keeps workspace-wide events such as policy and team changes. The choice is remembered in your browser; **Reset to all** shows everything again. The button appears once two or more repositories are connected.",
      },
      {
        id: "fresh",
        q: "How quickly do changes show up?",
        a: "Within seconds when the repository webhook is in place: a push, a new PR or a published release is scored straight away and the screens refresh on their own. A background sync also runs every 2 minutes (`SYNC_INTERVAL_SECONDS`) as a safety net, and you can press **Sync now** at any time. If Release Steward can no longer read a repository, a banner says since when and how to reconnect GitHub.",
      },
      {
        id: "draft",
        q: "Why didn't my pull request get a score?",
        a: "Draft pull requests aren't scored. Mark the PR **Ready for review** and it's scored on the next webhook or sync. Closed PRs keep their last score.",
      },
    ],
  },
  {
    id: "risk",
    title: "Risk scores and recommendations",
    icon: "target",
    items: [
      {
        id: "how",
        q: "How is the risk score worked out?",
        a: "The Release Intelligence Engine adds up points from rules, and every point is listed with its evidence on the release page. The main drivers are:\n\n- **What changed**: migrations, payments, authentication, infrastructure, API contracts and other sensitive areas (all change categories together are capped at 40 points)\n- **Size**: number of commits and pull requests\n- **Breaking or destructive changes**, reverts and hotfixes\n- **Process**: commits without a PR, PRs merged very quickly, PRs without a description\n- **Timing**: Friday to Sunday, or outside 06:00–18:00 UTC\n- **Mitigations** lower the score: feature flags, test changes, small batches, docs-only releases\n\nThe full rule table is in `docs/ENGINE.md`.",
      },
      {
        id: "levels",
        q: "What do Low, Medium, High and Critical mean?",
        a: "- **Low**: under 30\n- **Medium**: 30 to 54\n- **High**: 55 to 74\n- **Critical**: 75 and above",
      },
      {
        id: "deterministic",
        q: "Will the same change always get the same score?",
        a: "Yes. The engine is deterministic: the same inputs always give the same result, and every assessment stores a fingerprint of its inputs (the input hash). That's what makes the scores defensible in an audit. A score only changes when the change itself changes: new commits, an edited description, new labels.",
      },
      {
        id: "confidence",
        q: "What does confidence mean?",
        a: "How much evidence the score is based on, from 5 to 100. It drops when there's little to go on: a very small change, the first release in a repository, PRs without descriptions or labels, or vague commit messages like \"fix\". A low-confidence score isn't wrong, just less certain, and the default policies ask for at least 40.",
      },
      {
        id: "recommendation",
        q: "How is the recommendation chosen?",
        a: "The first rule that matches wins:\n\n1. **Block** if risk is 80 or more, if a change is both destructive and breaking, or if rollback and business impact are both 75 or more\n2. **Delay** if risk is 55 or more and it was published Friday to Sunday or out of hours, or if it contains 2 or more reverts\n3. **Approve with conditions** if risk is 35 or more, confidence is under 50, or rollback or blast radius is 50 or more\n4. **Approve** otherwise\n\nConditions come from what changed. For example, migrations add \"Verify the down-migration in staging\".",
      },
    ],
  },
  {
    id: "governance",
    title: "Policies and approvals",
    icon: "shield",
    items: [
      {
        id: "gate",
        q: "What is a policy gate?",
        a: "Every open change is checked against your policies and gets one of three results:\n\n- **Compliant**: nothing outstanding\n- **Needs action**: something still has to happen, usually an approval\n- **Blocked**: a policy set to **block** has failed\n\nA hard gate beats the score: a Blocked change stays blocked however low its risk.",
      },
      {
        id: "policies",
        q: "Which policies are there, and can I change them?",
        a: "Yes, on the [Policies](/policies) page. Each policy can be set to **block**, **warn** or **off**, and most have a threshold you can adjust. They are: risk within appetite (default maximum 70), the engine doesn't recommend Block or Delay, enough evidence to decide (minimum confidence 40), required approvals complete, segregation of duties, rollback plan signed off, breaking changes need a major version, every change peer-reviewed, changes documented, and released inside the change window (06:00–16:00 UTC by default). Every change to a policy is recorded in the audit log.",
      },
      {
        id: "who",
        q: "Who has to approve a change?",
        a: "Release Steward asks for the roles the assessment calls for, such as Engineering lead, Security, API owner or the Change Advisory Board for higher-risk changes. Each request can only be decided by someone who holds that role on the [Team](/team) page. Open requests are listed on [Approvals](/approvals) and on each release's page.",
      },
      {
        id: "team",
        q: "How do I add my team and give people roles?",
        a: "On the [Team](/team) page, add each person by their GitHub username and pick their roles (a person can hold several). Then send them the Release Steward link: they sign in with their own GitHub account and see your workspace.\n\n- They see **Approve / Reject** only for the roles they hold, and \"Waiting for …\" for the rest\n- **Admins** can also connect repositories, change policies and manage the team\n- Every decision is recorded in the audit log under their own name\n- Removing someone ends their access straight away\n\nUntil you add anyone, you hold every role yourself.",
      },
      {
        id: "entra",
        q: "How do I add someone with their work email?",
        a: "An admin opens [Team](/team). The first time, set up **Microsoft Entra ID** at the bottom of the page: an app registration in your tenant with the Microsoft Graph application permissions **User.Read.All** and **Mail.Send** (with admin consent), a client secret, the redirect URI shown on the page, and the mailbox the welcome email comes from. Use **Test connection** and **Send a test email** to check it.\n\nThen, under **Add a person**, choose **Work email (Microsoft)**, enter their email and pick their roles. Release Steward looks them up in your directory and only adds them if the account exists and is enabled. It shows their name and job title, and emails them their role, a short explanation of Release Steward and a **Sign in with Microsoft** link.",
      },
      {
        id: "entra-signin",
        q: "How do people added by work email sign in?",
        a: "With **Sign in with Microsoft**, from the link in their welcome email or from the [sign-in page](/signin). Release Steward only lets them in if Microsoft confirms it's the same Entra account that was added: same tenant and same user. If the account is later disabled in Entra, **Check in Entra** on their row ends their access. Removing someone from the team ends it straight away. If a welcome email fails (usually a missing Mail.Send consent), the error shows on their row; fix it and use **Send email**.",
      },
      {
        id: "count",
        q: "Why does the Approvals count not match what I see on a release?",
        a: "The number next to **Approvals** in the sidebar counts every request waiting for **your** roles, across all open pull requests and recent releases, not just the one you're looking at. The [Approvals](/approvals) page lists them all.",
      },
      {
        id: "superseded",
        q: "Why did an approval disappear?",
        a: "Approvals are tied to the exact assessment that was approved. If the change is re-scored (for example, new commits were pushed), the earlier approval is marked **superseded** and a new request is raised. Nobody can approve one version of a change and ship another.",
      },
      {
        id: "self",
        q: "Can I approve my own change?",
        a: "You can, but the segregation of duties policy flags it and the audit log records it as a self-approval. Set that policy to **block** if your controls require a second person.",
      },
    ],
  },
  {
    id: "history",
    title: "Release history",
    icon: "history",
    items: [
      {
        id: "outcomes",
        q: "How does Release Steward know whether a release went well?",
        a: "An outcome you record always wins. For now that's done through the API (`PUT /api/repositories/:id/releases/:releaseId/outcome`, see `docs/MEMORY.md`). Otherwise Release Steward infers it carefully from what happened next:\n\n- The next release reverts its PRs: **rolled back**\n- A hotfix or patch release within 72 hours: **hotfixed**\n- No revert or hotfix within 7 days: **success**\n- Less than 7 days observed: too early to tell\n\nOutcomes feed the change failure rate and the similar-releases panel.",
      },
      {
        id: "similar",
        q: "What are similar releases?",
        a: "Past releases with a similar shape: the same kinds of change, size, timing and risk. If similar releases often needed a hotfix or caused an incident, the panel says so and lists what went wrong, so you can act before it happens again.",
      },
    ],
  },
  {
    id: "ai",
    icon: "zap",
    title: "AI analysis",
    items: [
      {
        id: "what",
        q: "What does the AI analysis do?",
        a: "On Release Details and [AI Analysis](/analysis), **Write an AI brief** asks Steward to read everything Release Steward knows about the change: the risk factors behind the score, the pull requests, linked epics and stories, CI/CD runs, policy results, approvals, similar past releases with their incidents, and the cost of failure. It writes a headline, the main risks, concrete recommendations (before merge, before deploy or after deploy), questions for the reviewer, and what the record doesn't show. You can also ask your own questions about the change.\n\nEvery statement cites labels such as **F1** (risk factor), **W2** (work item), **P1** (pipeline run) or **S1** (similar release); Release Steward drops any citation that isn't in the record. A brief is reused until the change is re-assessed, and marked out of date when it is.",
      },
      {
        id: "safe",
        q: "Does AI change the score or the decision?",
        a: "No. Risk scores, recommendations, policy results and approvals come from Release Steward's deterministic engine and your policies, exactly as before. The AI explains and advises; it never feeds back into them, so scores stay reproducible and auditable. Treat its output like a colleague's notes: useful, but check it.",
      },
      {
        id: "turn-on",
        q: "How do we turn it on, and what data does it send?",
        a: "AI analysis uses your organisation's own AI provider and key, so the usage is billed to your account with that provider. An admin goes to [Organisation](/organisation) → **AI analysis**, chooses **Anthropic (Claude)**, **OpenAI** or **Microsoft Azure OpenAI**, pastes the API key, picks the model (or, for Azure, the deployment name and endpoint) and a daily limit, and chooses **Save and test**. Release Steward makes one tiny test call and only saves the key if it works. Then the admin turns AI analysis on.\n\nOnly the record of the release or pull request someone asks about is sent to that provider, under your organisation's own agreement with it. No source code is sent. The key is encrypted, never shown again and left out of data exports. Each brief and answer is kept with your organisation's data, and every request, and every change to the key, is in the [audit log](/audit).",
      },
      {
        id: "copilot",
        q: "Can we use Microsoft Copilot?",
        a: "Microsoft Copilot doesn't offer an API that other products can use. If your organisation is on Microsoft, choose **Microsoft Azure OpenAI**: it runs the same kind of models in your own Azure subscription and region. Create an Azure OpenAI resource and a model deployment, then paste the key, endpoint and deployment name on [Organisation](/organisation).",
      },
    ],
  },
  {
    id: "docs",
    title: "Documents and audit",
    icon: "file",
    items: [
      {
        id: "documents",
        q: "Which documents can I download?",
        a: "From any release or PR page, using **Documents**: the PR comment, an email summary, an executive brief, a Change Advisory Board packet and an audit evidence pack (a ZIP with a SHA-256 manifest). They're all generated from the same stored assessment, so they always agree with each other.",
      },
      {
        id: "audit",
        q: "Can the audit log be changed?",
        a: "No. Every event is chained to the one before it by a hash, so editing or deleting any entry breaks the chain from that point on, and the [Audit log](/audit) page shows whether the chain verifies.",
      },
    ],
  },
  {
    id: "inventory",
    title: "Services and notifications",
    icon: "server",
    items: [
      {
        id: "services",
        q: "What's on the Services page?",
        a: "One row per service (each connected repository) with its latest release and decision, open pull requests, average risk over 90 days, change failure rate and sync health. Open a service to see what it depends on and what depends on it.",
      },
      {
        id: "dependencies",
        q: "Where do the dependencies come from?",
        a: "From each repository's `.releasesteward.yml` and `catalog-info.yaml`, its package manifests (`package.json`, `go.mod`, `requirements.txt`, `pom.xml`) and services named in pull requests. A `.releasesteward.yml` that declares them is the most accurate; see `docs/GRAPH.md`. A repository that still has the older `.releaseiq.yml` keeps working; `.releasesteward.yml` wins when both are there.",
      },
      {
        id: "notifications",
        q: "What do notifications show?",
        a: "The bell lists what **needs your attention** (changes waiting for approval, changes blocked by policy, repositories whose sync is failing) and **recent activity** from the last 14 days (new scores, approvals and rejections, policy changes). **Mark all as read** clears the count; things that need attention stay listed until they're resolved.",
      },
    ],
  },
  {
    id: "methodology",
    title: "Methodologies and cost of failure",
    icon: "target",
    items: [
      {
        id: "what",
        q: "What does a delivery methodology do in Release Steward?",
        a: "Each repository can follow a methodology: Agile (Scrum), Kanban, TDD, BDD, DevOps / continuous delivery, Trunk-based development, Waterfall / V-model or SAFe. Release Steward checks every pull request and release against that methodology's practices (for example, TDD wants tests with every change; Waterfall wants sign-off and a planned window) and shows a **conformance** score on the release page and in AI Analysis.\n\nConformance sits next to the risk score and never changes it, so scores stay comparable between teams that work differently. See [Methodologies](/methodologies).",
      },
      {
        id: "set",
        q: "How do I set a repository's methodology?",
        a: "Three ways, and the first one found wins:\n\n1. **In Release Steward:** an admin picks it for the service on the [Services](/services) page\n2. **In the repository:** add `methodology: scrum` (or `kanban`, `tdd`, `bdd`, `devops`, `trunk`, `waterfall`, `safe`) to its `.releasesteward.yml`, then re-import\n3. **Workspace default:** set on the [Policies](/policies) page (Delivery methodology) or under \"Downtime costs and defaults\" on the Services page",
      },
      {
        id: "preset",
        q: "What does \"Apply policy preset\" do?",
        a: "Each methodology has a matching set of policy settings. For example, Waterfall blocks releases outside the change window and without a signed-off rollback plan; DevOps turns the change window off and caps risk at 60. Applying a preset changes the workspace's [Policies](/policies), which are shared by every repository, and each change is recorded in the audit log. Only admins can apply one.",
      },
      {
        id: "cost",
        q: "How is the cost of failure worked out?",
        a: "For every release and pull request, Release Steward estimates what a failure would cost across its blast radius:\n\n- **If it fails:** outage time × (the service's cost per hour + each affected downstream service's cost per hour × how likely it is to be affected)\n- **Expected:** chance of failure × if it fails\n- **Worst case:** a longer outage with every downstream service down\n\nOutage time is the time to notice plus the engine's rollback estimate. The chance of failure comes from similar past releases once there are at least 3 with recorded outcomes; until then it's a default for the risk level (Low 1%, Medium 5%, High 18%, Critical 40%). Every assumption is listed under the figures.",
      },
      {
        id: "costs",
        q: "How do I set downtime costs?",
        a: "On the [Services](/services) page, an admin opens a service and enters its cost per hour of downtime. Services without their own cost use a default by criticality (high, medium, low), which you set under **Downtime costs and defaults** on the same page, along with the currency (US dollars by default; rand, euro and pound are available). Changing the currency doesn't convert amounts.",
      },
    ],
  },
  {
    id: "work",
    title: "Jira and Azure DevOps",
    icon: "flag",
    items: [
      {
        id: "link",
        q: "How does Release Steward know which story or task a release delivers?",
        a: "It reads work item keys from pull request titles, descriptions and branch names, and from commit messages: `PAY-123` for Jira, `AB#123` for Azure Boards, or a link to the item. A release covers all the pull requests in it, so the **Linked work** card on the release page shows every epic, feature, story, task and bug it touches, and how many of its pull requests reference one.\n\nThis works without a connector; connecting Jira or Azure DevOps adds each item's type, title, status and the feature and epic it belongs to.",
      },
      {
        id: "connect",
        q: "How do I connect Jira or Azure DevOps?",
        a: "An admin opens [Connectors](/connectors):\n\n- **Jira Cloud:** your site URL (`https://your-company.atlassian.net`), your account email and an API token from id.atlassian.com\n- **Jira Data Center:** your Jira URL and a personal access token, with the email left empty\n- **Azure DevOps:** your organisation URL (`https://dev.azure.com/your-org`) and a personal access token with the Work Items (Read) scope\n\nRelease Steward only reads work items. Tokens are encrypted and never shown again. Use **Test connection** to check, and work items are refreshed after every GitHub sync.",
      },
      {
        id: "enforce",
        q: "Can I require every change to be linked to a work item?",
        a: "Yes: switch on the **Changes linked to work items** policy on [Policies](/policies) and set how many pull requests must reference a work item. The Scrum, BDD, Waterfall and SAFe presets switch it on for you, and those methodologies also check \"work traced to stories\" in their conformance score.",
      },
      {
        id: "readiness",
        q: "Can I see whether a sprint or fix version is ready to release?",
        a: "Yes: open [Release readiness](/readiness). It lists your active, upcoming and recently closed Jira sprints and fix versions and Azure DevOps iterations. For each one it shows every work item in it, the pull requests and releases that carry them (including through sub-tasks), and their risk, policy gate, pending approvals and test results.\n\nThe verdict is **Not ready** when a linked change is blocked by a gate, Release Steward recommends blocking it, its tests fail, or the end date has passed with work open; **At risk** when approvals are pending, a gate needs action, a change is high risk, or work is open with two days or less to go; otherwise **Ready**. **Refresh** lists the items from your tracker; active sprints also refresh after every GitHub sync.",
      },
    ],
  },
  {
    id: "pipelines",
    title: "Pipelines (CI/CD)",
    icon: "zap",
    items: [
      {
        id: "what",
        q: "Which pipelines does Release Steward find, and how?",
        a: "It matches CI/CD runs to the commits a release or pull request is made of: the pull request's head and merge commits, or every commit and merge commit in a release. The **Pipelines** card on Release Details and AI Analysis shows each run, its stages, whether it passed, and the environments the change reached (for example Staging → Production).\n\nSupported tools:\n\n- **GitHub Actions** and GitHub deployments: always on, using your GitHub sign-in\n- **AWS Developer Tools:** CodePipeline executions (by source revision), CodeBuild builds and CodeDeploy deployments (the deployment group is the environment)\n- **Azure Pipelines:** builds and multi-stage pipelines\n- **Jenkins:** jobs you name, with Pipeline stages\n- **GitLab CI:** pipelines, jobs and environments\n\nRuns are fetched after every GitHub sync and never make a sync fail.",
      },
      {
        id: "aws",
        q: "How do I connect AWS CodePipeline, CodeBuild and CodeDeploy?",
        a: "An admin opens [Connectors](/connectors#pipelines), chooses **AWS Developer Tools** and enters an access key ID, secret access key and region.\n\nCreate a dedicated IAM user for Release Steward and attach the read-only policy shown on the page (copy it with one click). It only allows listing pipelines, executions, builds and deployments: Release Steward can't start, stop, change or approve anything. The secret is encrypted and never shown again, and the key ID is masked.",
      },
      {
        id: "others",
        q: "What do Azure Pipelines, Jenkins and GitLab need?",
        a: "- **Azure Pipelines:** your organisation URL and a personal access token with the Build (Read) scope; optionally the projects to look in\n- **Jenkins:** your Jenkins URL, a user and API token, and the job names (`folder/job` for jobs in folders)\n- **GitLab CI:** your GitLab URL (GitLab.com by default), a token with `read_api`, and the project paths, such as `acme/payments-api`\n\nUse **Test connection** to check each one.",
      },
      {
        id: "policy",
        q: "Can I stop a release whose pipeline failed?",
        a: "Yes: switch on **Pipeline passed before release** on [Policies](/policies). It looks at the latest run of every pipeline for the change: a failed run blocks (or warns), a running one waits, and you choose whether a change with no run at all fails. The DevOps, trunk-based, TDD and Waterfall presets switch it on, and DevOps, trunk-based and TDD also check \"automated pipeline passed\" in their conformance score.",
      },
      {
        id: "tests",
        q: "Can Release Steward use our test results and coverage?",
        a: "Yes. Add one step to your pipeline that uploads the test report (JUnit XML, which almost every test runner can write) and, if you have it, coverage (Cobertura, JaCoCo, LCOV or Istanbul). An admin creates the upload token and copies the step from [Connectors](/connectors#tests). It works with any CI tool.\n\nResults count towards the risk score of the release or pull request they belong to: failing tests add up to 20 points and **delay** the change until they pass, low coverage adds a little, and passing tests with good coverage lower the score. The **Tests** card on Release Details shows each suite, its coverage and the failing tests. To make passing tests a rule, switch on **Tests passed in CI** on [Policies](/policies), optionally with a minimum coverage.",
      },
      {
        id: "deployments",
        q: "Can Release Steward hold a deployment until the release is approved?",
        a: "Yes, for GitHub Actions deployments to a GitHub environment. Release Steward becomes a **deployment protection rule** on that environment: when a job deploys to it, GitHub waits for Release Steward's answer.\n\n- **Approved** when the release or pull request the commit belongs to passes its policy gate\n- **Rejected** when the gate is blocked, naming the policies that block it\n- **Waiting** while approvals are still to come; it's decided as soon as the last one is given, and rejected after the longest wait you set (24 hours by default)\n\nA commit Release Steward can't match to a change gets 10 minutes for a sync, then is rejected unless you choose to let it through. Release Steward doesn't run or start anything: your pipeline stays where it is.\n\nTo set it up, an admin turns on **Deployment protection** on [Organisation](/organisation#deployments) and chooses the environments, then on GitHub adds Release Steward under the repository's **Settings → Environments → Deployment protection rules**. Every request and answer is in the [audit log](/audit) and on the change's Release Details page.",
      },
    ],
  },
  {
    id: "own-methodology",
    title: "Your own methodology",
    icon: "layers",
    items: [
      {
        id: "custom",
        q: "We have our own delivery framework. Can Release Steward check against it?",
        a: "Yes. On [Methodologies](/methodologies), an admin creates your organisation's methodology: build it in the form, start from a built-in (**Use as a template**), or **Import YAML or JSON**. Describe its practices (from building blocks such as batch size, cadence, peer review, tests, traceability, pipelines, environments and your own rules), its **stage gates** (for example SIT → UAT → CAB) and the roles that must always sign off. Then assign it to repositories on the Services page, make it the workspace default on the Policies page, or declare it in a repository's .releasesteward.yml (`methodology: your-id`).",
      },
      {
        id: "versions",
        q: "What happens when we change our methodology?",
        a: "Every save publishes a new version; the latest is used from then on, and earlier versions stay available to download for audit. The audit log records who changed what (for example \"added gate uat; now requires Change Advisory Board sign-off\"), and Release Details shows which version a change was checked against.",
      },
      {
        id: "gates-approvals",
        q: "How do stage gates and required sign-offs work?",
        a: "Gates are checked in order on Release Details and AI Analysis: each shows passed, waiting or blocked, with the reason, and the card shows the stage the change has reached. Roles listed under **Always requires sign-off from** get an approval request for every change in repositories that follow the methodology, just like the ones the risk engine asks for.",
      },
    ],
  },
  {
    id: "login",
    title: "Logging in and MFA",
    icon: "shield",
    items: [
      {
        id: "how",
        q: "How do I log in?",
        a: "Open Release Steward and choose **Please log in**. Use **Continue with Microsoft** if your organisation added you by work email, or **Continue with GitHub** if you connect repositories or were added by GitHub username. Every login is then confirmed with multi-factor authentication: if your Microsoft login already asked for MFA you go straight in; otherwise Release Steward asks for the 6-digit code from your authenticator app.",
      },
      {
        id: "setup",
        q: "How do I set up the authenticator app?",
        a: "The first time Release Steward asks for a code, it shows a QR code. Scan it with Microsoft Authenticator, Google Authenticator, Authy or 1Password, and enter the 6-digit code the app shows. You then get 10 recovery codes: download or copy them and keep them somewhere safe, because each lets you log in once if you lose your phone.",
      },
      {
        id: "switch-account",
        q: "How do I log in with a different GitHub account?",
        a: "Log out, then choose **Continue with GitHub**. GitHub asks which account to use: pick **Use a different account** and sign in with the other one. Logging out of Release Steward doesn't log you out of GitHub, so without that choice GitHub keeps using the account that's logged in on github.com in this browser.",
      },
      {
        id: "lost",
        q: "I lost my phone",
        a: "On the code screen, choose **Lost your phone? Use a recovery code**. If you have no recovery codes left, ask a workspace admin to use **Reset MFA** on your row on the [Team](/team) page (the organisation owner asks Release Steward). You'll set up a new authenticator app at your next login.",
      },
      {
        id: "logged-out",
        q: "Why was I logged out?",
        a: "For security, sessions end when you close the browser, after 30 minutes without activity, and 12 hours after you logged in. Log in again to carry on; nothing you did is lost.",
      },
      {
        id: "security-report",
        q: "How is Release Steward kept secure, and how do I report a problem?",
        a: "Every change to Release Steward goes through automated tests, secret scanning, dependency audits and static security analysis before it ships, and dependencies are kept up to date automatically. Access to production is limited to named people with multi-factor authentication, and there's a written incident response plan: we tell you within 48 hours if a breach affects your personal information. The [Security page](/legal/security) has the details. To report a vulnerability, use the contact on that page; please don't post it publicly.",
      },
      {
        id: "too-many",
        q: "It says \"Too many attempts\" or \"Too many wrong codes\"",
        a: "To stop people guessing codes, Release Steward pauses logins after too many tries: five wrong codes end a login attempt, and ten wrong codes within 15 minutes pause your account for 15 minutes. Wait for the time shown and try again with a fresh code from your authenticator app. If you can't get in, a workspace admin can use **Reset MFA** on the [Team](/team) page, which also lifts the pause.",
      },
    ],
  },
  {
    id: "organisation",
    title: "Your organisation and plan",
    icon: "layers",
    items: [
      {
        id: "private",
        q: "Who can see my organisation's data?",
        a: "Only the people on your [Team](/team). Each organisation on Release Steward is kept separate: repositories, releases, approvals, policies, the audit log and connector settings are only ever shown to that organisation's members.",
      },
      {
        id: "plan",
        q: "What happens when the free trial ends?",
        a: "Nothing is deleted. You can still see everything, but you can't make changes, and Release Steward stops syncing until a plan is in place. An admin chooses a plan on the [Organisation](/organisation) page: where card payment is available, **Subscribe** to Team or Business and the plan changes as soon as the payment goes through; otherwise ask for a plan and Release Steward sets it up and invoices you. Enterprise is always arranged with Release Steward. The page also shows how many repositories and people your plan allows and how many you use.",
      },
      {
        id: "limits",
        q: "I can't connect another repository or add another person",
        a: "Your plan's limit has been reached. The [Organisation](/organisation) page shows your usage; ask for a bigger plan there.",
      },
      {
        id: "export",
        q: "Can we download all our data?",
        a: "Yes. An admin opens the [Organisation](/organisation) page and chooses **Download all data** under **Your data**. You get a ZIP with every record (releases, assessments, approvals, policies, team, settings, connectors and the full audit log) as JSON, plus a manifest of SHA-256 checksums so you can show nothing was changed. Secrets such as access tokens are left out.",
      },
      {
        id: "delete",
        q: "How do we delete our organisation?",
        a: "The owner opens the [Organisation](/organisation) page, chooses **Delete organisation…** and types the organisation's name. The organisation becomes read-only for 14 days, so you can still download your data, and any admin can cancel during that time. After that everything is deleted: your data, your people's Release Steward accounts, the GitHub webhooks, and any subscription. Encrypted backups containing it are overwritten within 14 days.",
      },
      {
        id: "billing",
        q: "How do I change plan, update our card or get invoices?",
        a: "An admin opens the [Organisation](/organisation) page and clicks **Manage billing**. That opens Stripe's secure billing page, where you can switch between Team and Business, update the card, download invoices or cancel. Cancelling takes effect at the end of the period you've paid for; after that the organisation becomes read-only and nothing is deleted. If a payment fails, a banner asks you to update your card while Stripe retries.",
      },
    ],
  },
  {
    id: "running",
    title: "Running Release Steward on your PC",
    icon: "server",
    items: [
      {
        id: "url",
        q: "The public URL says \"can't reach this page\"",
        a: "The free Cloudflare quick tunnel gives you a new random URL whenever the tunnel restarts (PC restart or sleep, Docker restart, `-Stop`). Sometimes the old address stops working while the tunnel container still looks healthy. Get a fresh one:\n\n- `.\\deploy\\start.ps1 -Stop`\n- `.\\deploy\\start.ps1`\n\nThen update your GitHub OAuth App with the new URL (next question). Webhooks are re-pointed automatically.",
      },
      {
        id: "redirect",
        q: "GitHub says \"redirect_uri is not associated with this application\"",
        a: "The public URL changed. In GitHub go to Settings → Developer settings → OAuth Apps → your Release Steward app and set:\n\n- **Homepage URL**: your new `https://….trycloudflare.com`\n- **Authorization callback URL**: the same URL followed by `/api/auth/github/callback`\n\n`start.ps1` prints both and copies the callback to your clipboard.",
      },
      {
        id: "permanent",
        q: "How do I get a URL that never changes?",
        a: "Use a named Cloudflare tunnel on a domain you manage in Cloudflare: create a tunnel in Zero Trust → Networks → Tunnels, point a public hostname at `http://releaseiq:3000`, then add `TUNNEL_TOKEN=…` and `PUBLIC_URL=https://…` to `.env.local` and run `start.ps1` again.",
      },
      {
        id: "check",
        q: "How do I check everything is working?",
        a: "Run `.\\deploy\\start.ps1 -Check`. It checks the app, the public URL, GitHub sign-in, webhook signatures, the live stream and the background sync, and says what to fix for anything that fails. `-Status` shows the containers and `-Logs` follows the app log.",
      },
      {
        id: "pull",
        q: "git pull says my local changes would be overwritten",
        a: "If it's only `package-lock.json`, an `npm install` changed it. Discard it with `git checkout -- package-lock.json` and pull again. Use `npm ci` from then on: it installs exactly what the lockfile says and never edits it.",
      },
      {
        id: "reset",
        q: "How do I start again with an empty database?",
        a: "`docker compose --profile quick down -v` deletes the data volume, then run `.\\deploy\\start.ps1`. This removes all imported data, approvals and the audit log, so only do it on a test setup.",
      },
    ],
  },
];
