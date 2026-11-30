// Narration for the ReleaseIQ demo video: one entry per scene, in order.
// `voice(f, live)` returns the voice-over. Numbers come from the seeded facts (facts.json) and
// from what the recorder observed, so every number spoken matches the screen.
// Plain English, about 130 words per minute, for heads of engineering and risk/compliance.

const c = (f, key) => f.changes[key];
const pts = (d) => `${Math.round(d.points)} points`;

export const WPM = 130;

export const SCENES = [
  {
    id: "dashboard",
    title: "Know the risk before you release.",
    subtitle: "Release governance for regulated teams",
    onScreen: "Dashboard: the live briefing, KPIs, open pull requests, recent releases, risk distribution and what needs attention.",
    voice: (f) =>
      `Every release is a bet. ReleaseIQ tells you the odds before you place it. ` +
      `This is Contoso Bank's release governance dashboard, built from ${f.counts.repos} connected GitHub repositories. ` +
      `At the top, a briefing says what needs a decision today. Below it: releases this week, the average risk of open changes, pending approvals and the change failure rate. ` +
      `Every open pull request is scored as a release candidate before it merges, and every GitHub release is assessed with a full explanation. ` +
      `The risk distribution shows where the exposure sits, and "Needs attention" lists the changes that are blocked or still waiting for sign-off. ` +
      `Nothing here is typed in by hand. ReleaseIQ reads pull requests, commits and releases straight from GitHub, so the picture is always current.`,
  },
  {
    id: "live",
    title: "Live scoring",
    subtitle: "Push to GitHub, see the new risk in seconds",
    onScreen: "A developer pushes to checkout-web PR #133. The webhook arrives, the PR is re-scored and the dashboard updates without a reload.",
    voice: (f, live) =>
      `This happens in real time. A developer has just pushed to checkout-web pull request 133: it now stores card tokens in a new database table. ` +
      `GitHub sends a webhook, ReleaseIQ imports the change and re-scores the pull request. ` +
      `The risk moves from ${live.pr133Before} to ${live.pr133After} out of 100, ${live.pr133Level.toLowerCase()} risk, and the screen updates on its own. Nobody pressed refresh. ` +
      `Scores are deterministic: the same code always gets the same score, and every point is explained.`,
  },
  {
    id: "details",
    title: "Why is it risky?",
    subtitle: "Every point explained, with evidence",
    onScreen: "payments-api PR #87: risk gauge, executive summary, the five impact dimensions, policy gate, approvals, risk contributors with evidence, the dependency graph, and similar past releases.",
    voice: (f) => {
      const p = c(f, "payments-api PR #87");
      const v = c(f, "payments-api v5.0.0");
      return (
        `Here is the riskiest open change: payments-api pull request 87, which replaces ledger postings with a batched settlement API. ` +
        `It scores ${p.risk} out of 100, ${p.level.toLowerCase()} risk, with ${p.confidence} percent confidence. ` +
        `Next to the score: business impact, technical impact, blast radius and how hard it is to roll back. On the right are the conditions to meet before deploying, in plain English. ` +
        `The policy gate says ${p.gate.toLowerCase()}, and the risk contributors show exactly why: ${p.drivers.map((d) => `${d.factor.toLowerCase()}, ${pts(d)}`).join("; ")}. Each one shows the change it came from, so a reviewer can check the evidence for themselves. ` +
        `The dependency graph shows what breaks if this fails: checkout-web depends on payments-api. ` +
        `And release memory compares changes like this with what happened before. The last breaking payments release, version 5.0.0, scored ${v.risk} and was rolled back after a severity-one incident.`
      );
    },
  },
  {
    id: "policies",
    title: "Policies",
    subtitle: "Your rules, enforced on every change",
    onScreen: "Policies: the risk appetite is lowered from 70 to 50, the gate re-evaluates and identity-svc PR #41 becomes blocked. It is then set back to 70.",
    voice: (f, live) =>
      `Risk scores inform. Policies decide. These are your release rules: risk appetite, required approvals, segregation of duties, rollback sign-off, change windows and more. Each one can block, warn or be switched off. ` +
      `Watch what happens if we lower the risk appetite from 70 to 50. Every open change is re-evaluated immediately: blocked changes go from ${live.blockedBefore} to ${live.blockedAfter}, because identity-svc pull request 41 now sits at the limit. ` +
      `We'll put it back to 70. Every policy change is recorded in the audit log with who made it.`,
  },
  {
    id: "approvals",
    title: "Approvals and teams",
    subtitle: "The right people sign off on the exact code that was assessed",
    onScreen: "Team: people and roles. Then, signed in as sam-sec (Security), PR #41 shows Approve only for Security; other roles show who they're waiting for. Sam approves with a comment, the badge drops and the audit log records it under sam-sec.",
    voice: (f) => {
      const p = c(f, "identity-svc PR #41");
      return (
        `Approvals are requested automatically, one for every role the change calls for. ` +
        `The team page shows who holds which role: Sam is Security, Dana is the database owner and an admin. ` +
        `Now we're signed in as Sam. Identity-svc pull request 41 rotates session signing keys, so it needs ${p.roles.length} approvals, including Security and the database owner. ` +
        `Sam only gets an Approve button for Security. For every other role, ReleaseIQ shows who it's waiting for. ` +
        `Sam approves with a comment. The Approvals badge drops straight away, and the audit log records the decision under Sam's own name. ` +
        `Approvals are tied to the exact assessment: if new code is pushed, they're requested again, so nobody signs off on code they haven't seen. ` +
        `And because Sam isn't the author, segregation of duties is satisfied.`
      );
    },
  },
  {
    id: "notifications",
    title: "Notifications",
    subtitle: "What needs you, and what happened",
    onScreen: "The bell: needs your attention and recent activity. Mark all as read.",
    voice: () =>
      `The bell keeps everyone on top of it. "Needs your attention" lists changes waiting for your approval and changes blocked by policy. ` +
      `Recent activity shows new scores, decisions and policy changes from the last two weeks. ` +
      `Mark all as read clears the count. Anything that still needs action stays listed until it's resolved.`,
  },
  {
    id: "services",
    title: "Services",
    subtitle: "Risk and dependencies across the estate",
    onScreen: "Services sorted by highest risk; payments-api expanded to show what it depends on and what uses it.",
    voice: () =>
      `Services gives the estate view: one row per repository, with its current risk, open pull requests and change failure rate. ` +
      `Sorted by highest risk, payments-api is at the top. Expand it to see its dependencies, ledger-core and identity-svc, and the service that uses it, checkout-web. ` +
      `These come from each repository's own service declaration, so before a release goes out you already know who would be affected if it fails. ` +
      `Change failure rate per service comes from recorded outcomes: payments-api has the rollback, so it stands out.`,
  },
  {
    id: "documents",
    title: "Audit-ready documents",
    subtitle: "Five formats from one assessment",
    onScreen: "Documents menu on payments-api v5.0.0: the CAB packet, then the audit evidence pack download.",
    voice: (f, live) =>
      `Every assessment produces the paperwork. From one assessment, ReleaseIQ generates the pull request comment, an email summary, an executive brief, a change advisory board packet and an audit evidence pack. ` +
      `Here's the CAB packet for the payments release: change class, scope, the full risk assessment, the implementation and backout plans, a sign-off table for each approver, and the policy gate. It's ready to print or attach to the change record. ` +
      `The evidence pack is a zip file, ${live.evidenceFile ? "downloaded here as " + live.evidenceFile.replace(/-RIQ-.*$/, "") + "," : ""} with a SHA-256 fingerprint for every document, so an auditor can prove nothing was changed afterwards.`,
  },
  {
    id: "analytics",
    title: "Analytics",
    subtitle: "Twelve weeks of risk, decisions and outcomes",
    onScreen: "Analytics: risk trend, recommendations per week, top risk drivers, average risk by repository and outcomes.",
    voice: (f, live) =>
      `Analytics shows the trend across twelve weeks: average and highest risk, the recommendations made each week, and the rules that contribute the most risk. ` +
      `${live.topDrivers?.length ? `Of the kinds of change, ${live.topDrivers.map((d) => d.toLowerCase()).join(" and ")} add the most risk across all releases. ` : ""}` +
      `Average risk by repository shows which teams carry the most. ` +
      `And outcomes are recorded${live.outcomes ? `: ${live.outcomes}` : ""}. So the change failure rate is measured, not estimated.`,
  },
  {
    id: "ask",
    title: "Ask ReleaseIQ",
    subtitle: "Questions in plain English, answers with sources",
    onScreen: "Ask ReleaseIQ: 'What needs my attention today?', then a cited release, then 'What's blocking this from shipping?'. Recorded with a simulated model response.",
    voice: () =>
      `Ask ReleaseIQ answers questions in plain English. "What needs my attention today?" It reads the portfolio and the policy gates, and answers with links to the releases it used. ` +
      `Click one, and ask about it directly: "What's blocking this from shipping?" The answer comes from the same assessment, policy gate and approvals you've just seen. It can't approve or change anything; it's read-only. ` +
      `This recording uses a simulated model response. With a real API key, the answer comes from Claude.`,
  },
  {
    id: "help",
    title: "Help & FAQ",
    subtitle: "Answers built in",
    onScreen: "Help & FAQ: search 'approval' and open 'How do I add my team and give people roles?'",
    voice: () =>
      `And when someone new joins, Help and FAQ is built in. Search for approval, and open "How do I add my team and give people roles?" for the steps.`,
  },
  {
    id: "closing",
    title: "ReleaseIQ",
    subtitle: "Know the risk before you release.",
    onScreen: "Closing card.",
    voice: () =>
      `ReleaseIQ: every change scored and explained, your policies enforced, the right people signing off, and audit-ready evidence for every release. Know the risk before you release.`,
  },
];

export const words = (s) => s.trim().split(/\s+/).length;
export const speakSeconds = (s) => (words(s) / WPM) * 60;
