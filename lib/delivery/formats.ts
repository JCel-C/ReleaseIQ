import { BRAND } from "../brand";
import { renderMarkdown } from "../engine/narrative";
import { evaluatePolicies, type GateResult } from "../governance/policies";
import { changeClass, DECISION_COLOR, escapeHtml, fmtDate, htmlPage, markdownToHtml, refId, sourceLine, subjectOf, type DeliveryContext } from "./common";

// ===================================================================== governance (shared)
const OUTCOME_LABEL: Record<string, string> = { pass: "Pass", blocked: "**Blocked**", warning: "Warning", action: "Action needed", na: "n/a", off: "Off" };

/** Gate for the documents: the recorded one, or the default policies (e.g. in the PR Action). */
export function gateOf(ctx: DeliveryContext): { gate: GateResult; source: "organisation" | "default" } {
  if (ctx.governance) return { gate: ctx.governance.gate, source: ctx.governance.policySource };
  return { gate: evaluatePolicies({ assessment: ctx.assessment, kind: ctx.assessment.tagName.startsWith("PR #") ? "pr" : "release" }), source: "default" };
}

function policyTable(gate: GateResult): string[] {
  return ["| Policy | Mode | Result | Detail |", "|---|---|---|---|", ...gate.results.filter((r) => r.outcome !== "off").map((r) => `| ${r.name} | ${r.mode} | ${OUTCOME_LABEL[r.outcome]} | ${r.detail.replace(/\|/g, "/")} |`)];
}

// ===================================================================== 1. PR comment
export const COMMENT_MARKER = "<!-- releaseiq-review -->";

/** The PR comment: a short verdict, then the full audit report collapsed. */
export function renderPrComment(ctx: DeliveryContext): string {
  const { assessment: a } = ctx;
  const n = a.narrative;
  const top = n.riskContributors.slice(0, 4);
  const lines = [
    COMMENT_MARKER,
    `## ${BRAND.bot} review: **${a.recommendation.decision}**`,
    "",
    `> ${a.risk.summary} ${a.recommendation.summary}`,
    "",
    "| Risk | Confidence | Business impact | Blast radius | Rollback |",
    "|---|---|---|---|---|",
    `| **${a.risk.score}/100** ${a.risk.level} | ${a.confidence.score}/100 ${a.confidence.level} | ${a.businessImpact.level} | ${a.blastRadius.level} | ${a.rollback.level} |`,
    "",
  ];
  const { gate, source } = gateOf(ctx);
  const flagged = gate.results.filter((r) => r.outcome === "blocked" || r.outcome === "warning" || r.outcome === "action");
  lines.push(`**Policy gate: ${gate.status}** _(${source === "default" ? "default policies" : "organisation policies"})_${flagged.length ? "" : ". All enabled policies pass."}`, "");
  if (flagged.length) lines.push(...flagged.map((r) => `- ${r.outcome === "blocked" ? "⛔" : r.outcome === "warning" ? "⚠️" : "⏳"} **${r.name}**: ${r.detail}`), "");
  if (top.length) lines.push("**Top risk contributors**", "", ...top.map((c) => `- **${c.factor}** (+${c.points}): ${c.why}${c.evidence.length ? ` _(${c.evidence.slice(0, 3).map((e) => e.ref).join(", ")})_` : ""}`), "");
  if (n.mitigatingFactors.present.length) lines.push(`**Mitigations found:** ${n.mitigatingFactors.present.map((m) => `${m.factor} (${m.points})`).join(", ")}`, "");
  if (a.recommendation.conditions.length) lines.push("**Before merging / deploying**", "", ...a.recommendation.conditions.map((c) => `- [ ] ${c}`), "");
  lines.push(`**Approvals suggested:** ${n.deploymentStrategy.approvals.map((x) => x.role).join(", ")}`, "");
  if (ctx.links?.run) lines.push(`**Documents:** executive brief, CAB packet, email summary and audit evidence pack are attached to the [workflow run](${ctx.links.run}) as artifacts.`, "");
  lines.push("<details><summary>Full assessment: technical summary, rollback plan, controls and audit narrative</summary>", "", renderMarkdown(n, { repository: ctx.repository, tag: a.tagName, engineVersion: a.engineVersion, inputHash: a.inputHash }).replace(/^# .*\n/, ""), "", "</details>", "");
  lines.push(`<sub>${refId(a)} · Release Steward engine v${a.engineVersion}: deterministic rules, every point explained · input \`${a.inputHash.slice(0, 12)}\`. Updated on every push to this PR.</sub>`);
  return lines.join("\n");
}

// ===================================================================== 2. Email summary
export interface EmailSummary {
  subject: string;
  text: string;
  html: string;
  eml: string; // RFC 5322 message with text + HTML alternatives (open in Outlook / Mail)
}

export function renderEmail(ctx: DeliveryContext): EmailSummary {
  const { assessment: a } = ctx;
  const n = a.narrative;
  const subject = `[${BRAND.name}] ${a.recommendation.decision}: ${subjectOf(ctx)} (risk ${a.risk.score}/100)`;
  const drivers = n.riskContributors.slice(0, 3);
  const links = [ctx.links?.pr && `Pull request: ${ctx.links.pr}`, ctx.links?.release && `Release: ${ctx.links.release}`, ctx.links?.run && `Documents & evidence pack: ${ctx.links.run}`, ctx.links?.app && `Open in ${BRAND.name}: ${ctx.links.app}`].filter(Boolean) as string[];

  const text = [
    n.executiveSummary.headline,
    "",
    n.executiveSummary.bottomLine,
    "",
    `Risk ${a.risk.score}/100 (${a.risk.level}) · Confidence ${a.confidence.score}/100 · Business impact ${a.businessImpact.level} · Blast radius ${a.blastRadius.level} · Rollback ${a.rollback.level}`,
    `Policy gate: ${gateOf(ctx).gate.status}. ${gateOf(ctx).gate.summary}`,
    "",
    drivers.length ? "Why:" : "",
    ...drivers.map((d) => `  - ${d.factor} (+${d.points}): ${d.why}`),
    ...(a.recommendation.conditions.length ? ["", "Before deploying:", ...a.recommendation.conditions.map((c) => `  [ ] ${c}`)] : []),
    "",
    `Approvals: ${n.deploymentStrategy.approvals.map((x) => x.role).join(", ")}`,
    `Window: ${n.deploymentStrategy.window}`,
    `Rollback: ${n.rollbackRecommendation.complexity}, ${n.rollbackRecommendation.estimatedTime}`,
    ...(links.length ? ["", ...links] : []),
    "",
    "--",
    sourceLine(a),
  ]
    .filter((l, i, arr) => !(l === "" && arr[i - 1] === ""))
    .join("\n");

  const c = DECISION_COLOR[a.recommendation.decision];
  const td = (k: string, v: string) => `<td style="padding:8px 12px;border:1px solid #eef2f6"><div style="font-size:11px;color:#64748b;text-transform:uppercase;letter-spacing:.04em">${k}</div><div style="font-size:15px;font-weight:600;color:#0f1b2d">${escapeHtml(v)}</div></td>`;
  const html = `<!DOCTYPE html><html><body style="margin:0;background:#f6f8fa;font-family:Segoe UI,Arial,sans-serif;color:#0f1b2d">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f6f8fa;padding:24px 0"><tr><td align="center">
<table role="presentation" width="640" cellpadding="0" cellspacing="0" style="background:#fcfdfe;border:1px solid #dce3eb;border-radius:8px">
<tr><td style="background:#0b1f3a;color:#fcfdfe;padding:14px 20px;font-size:15px;font-weight:600;border-radius:8px 8px 0 0">${BRAND.name} <span style="color:#5fd9ce;font-weight:400">· release risk assessment</span></td></tr>
<tr><td style="padding:20px">
<div style="font-size:13px;color:#64748b">${escapeHtml(subjectOf(ctx))} · ${refId(a)}</div>
<div style="display:inline-block;margin:10px 0;padding:6px 12px;border-radius:6px;background:${c.bg};color:${c.fg};font-weight:700;font-size:16px">${escapeHtml(a.recommendation.decision)}</div>
<p style="margin:6px 0 14px;line-height:1.5">${escapeHtml(n.executiveSummary.bottomLine)}</p>
<p style="margin:0 0 14px;font-size:13px"><strong>Policy gate: ${escapeHtml(gateOf(ctx).gate.status)}.</strong> ${escapeHtml(gateOf(ctx).gate.summary)}</p>
<table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%"><tr>${td("Risk", `${a.risk.score}/100 ${a.risk.level}`)}${td("Confidence", `${a.confidence.score}/100`)}${td("Business", a.businessImpact.level)}${td("Blast radius", a.blastRadius.level)}${td("Rollback", a.rollback.level)}</tr></table>
${drivers.length ? `<h3 style="font-size:14px;margin:18px 0 6px">Why</h3><ul style="margin:0 0 0 18px;padding:0">${drivers.map((d) => `<li style="margin:4px 0"><strong>${escapeHtml(d.factor)}</strong> (+${d.points}): ${escapeHtml(d.why)}</li>`).join("")}</ul>` : ""}
${a.recommendation.conditions.length ? `<h3 style="font-size:14px;margin:18px 0 6px">Before deploying</h3><ul style="margin:0 0 0 18px;padding:0">${a.recommendation.conditions.map((x) => `<li style="margin:4px 0">${escapeHtml(x)}</li>`).join("")}</ul>` : ""}
<p style="margin:16px 0 4px;font-size:13px"><strong>Approvals:</strong> ${escapeHtml(n.deploymentStrategy.approvals.map((x) => x.role).join(", "))}<br><strong>Rollback:</strong> ${escapeHtml(`${n.rollbackRecommendation.complexity}, ${n.rollbackRecommendation.estimatedTime}`)}</p>
${links.length ? `<p style="margin:12px 0 0;font-size:13px">${[ctx.links?.pr && `<a href="${escapeHtml(ctx.links.pr)}" style="color:#0078d4">Pull request</a>`, ctx.links?.release && `<a href="${escapeHtml(ctx.links.release)}" style="color:#0078d4">Release</a>`, ctx.links?.run && `<a href="${escapeHtml(ctx.links.run)}" style="color:#0078d4">Documents &amp; evidence pack</a>`, ctx.links?.app && `<a href="${escapeHtml(ctx.links.app)}" style="color:#0078d4">Open in ${BRAND.name}</a>`].filter(Boolean).join(" · ")}</p>` : ""}
</td></tr>
<tr><td style="padding:10px 20px;border-top:1px solid #eef2f6;font-size:11px;color:#64748b">${escapeHtml(sourceLine(a))}</td></tr>
</table></td></tr></table></body></html>`;

  const boundary = `releasesteward-${a.inputHash.slice(0, 24)}`;
  const date = new Date(ctx.generatedAt).toUTCString().replace("GMT", "+0000");
  const encSubject = /^[\x20-\x7e]*$/.test(subject) ? subject : `=?UTF-8?B?${Buffer.from(subject, "utf8").toString("base64")}?=`;
  const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64").replace(/.{76}/g, "$&\r\n");
  const eml = [
    "MIME-Version: 1.0",
    `Date: ${date}`,
    `From: ${BRAND.name} <no-reply@releasesteward.local>`,
    `To: ${ctx.recipients?.length ? ctx.recipients.join(", ") : "undisclosed-recipients:;"}`,
    `Subject: ${encSubject}`,
    `Message-ID: <${refId(a).toLowerCase()}.${a.inputHash.slice(8, 20)}@releasesteward.local>`,
    `X-ReleaseIQ-Reference: ${refId(a)}`,
    `X-ReleaseIQ-Input-Hash: ${a.inputHash}`,
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: base64",
    "",
    b64(text),
    `--${boundary}`,
    "Content-Type: text/html; charset=utf-8",
    "Content-Transfer-Encoding: base64",
    "",
    b64(html),
    `--${boundary}--`,
    "",
  ].join("\r\n");

  return { subject, text, html, eml };
}

// ===================================================================== 3. Executive brief
export function renderExecutiveBrief(ctx: DeliveryContext): { markdown: string; html: string } {
  const { assessment: a } = ctx;
  const n = a.narrative;
  const s = a.signals;
  const exposure = n.businessImpact.affectedAreas.slice(0, 2);
  const md = [
    `# Executive brief: ${subjectOf(ctx)}`,
    "",
    `**${refId(a)}** · prepared ${fmtDate(ctx.generatedAt)}`,
    "",
    `> **Decision: ${a.recommendation.decision}.** ${n.executiveSummary.bottomLine}`,
    "",
    `**Policy gate: ${gateOf(ctx).gate.status}.** ${gateOf(ctx).gate.summary}${ctx.governance ? ` Approvals: ${ctx.governance.approvals.filter((x) => x.status === "approved").length} of ${ctx.governance.approvals.length} given.` : ""}`,
    "",
    "## What's shipping",
    "",
    `${s.pullCount} pull request${s.pullCount === 1 ? "" : "s"} and ${s.commitCount} commit${s.commitCount === 1 ? "" : "s"} from ${s.authorCount} author${s.authorCount === 1 ? "" : "s"}. ${a.technicalImpact.summary}`,
    "",
    "## Why this decision",
    "",
    ...(n.riskContributors.length ? n.riskContributors.slice(0, 3).map((c) => `- **${c.factor}**: ${c.why}`) : ["- No significant risk drivers."]),
    "",
    "## Business exposure",
    "",
    exposure.length ? exposure.map((e) => `- **${e.area}**: ${e.consequence}`).join("\n") : `- ${n.businessImpact.body}`,
    "",
    "## If it goes wrong",
    "",
    `- **Blast radius:** ${a.blastRadius.level}. ${a.blastRadius.summary}`,
    `- **Recovery:** ${n.rollbackRecommendation.complexity} complexity, ${n.rollbackRecommendation.estimatedTime.toLowerCase()}.`,
    ...(n.rollbackRecommendation.pointOfNoReturn ? [`- **Point of no return:** ${n.rollbackRecommendation.pointOfNoReturn}`] : []),
    "",
    "## What we need",
    "",
    ...(a.recommendation.conditions.length ? a.recommendation.conditions.slice(0, 4).map((c) => `- ${c}`) : ["- Nothing beyond the standard process."]),
    ...(a.recommendation.conditions.length > 4 ? [`- …and ${a.recommendation.conditions.length - 4} more in the CAB packet.`] : []),
    `- **Sign-off:** ${n.deploymentStrategy.approvals.map((x) => x.role).join(", ")}`,
    "",
    "| Risk | Confidence | Business impact | Blast radius | Rollback |",
    "|---|---|---|---|---|",
    `| ${a.risk.score}/100 ${a.risk.level} | ${a.confidence.score}/100 ${a.confidence.level} | ${a.businessImpact.level} | ${a.blastRadius.level} | ${a.rollback.level} |`,
    "",
    `_${sourceLine(a)}_`,
  ].join("\n");
  return { markdown: md, html: htmlPage(`Executive brief: ${subjectOf(ctx)}`, markdownToHtml(md)) };
}

// ===================================================================== 4. CAB packet
export function renderCabPacket(ctx: DeliveryContext): { markdown: string; html: string } {
  const { assessment: a } = ctx;
  const n = a.narrative;
  const ds = n.deploymentStrategy;
  const rb = n.rollbackRecommendation;
  const cc = changeClass(a);
  const md = [
    `# Change Advisory Board packet: ${subjectOf(ctx)}`,
    "",
    "| Field | Value |",
    "|---|---|",
    `| Change reference | ${refId(a)} |`,
    `| Change class | **${cc.cls}**: ${cc.reason} |`,
    `| Service / repository | ${ctx.repository} |`,
    `| Version / change | ${a.tagName} |`,
    `| Recommendation | **${a.recommendation.decision}** |`,
    `| Policy gate | **${gateOf(ctx).gate.status}**: ${gateOf(ctx).gate.summary} |`,
    `| Proposed window | ${ds.window} |`,
    `| Prepared | ${fmtDate(ctx.generatedAt)} by Release Steward (automated, deterministic) |`,
    ...(ctx.links?.pr ? [`| Pull request | ${ctx.links.pr} |`] : []),
    ...(ctx.links?.release ? [`| Release | ${ctx.links.release} |`] : []),
    "",
    "## 1. Change summary",
    "",
    a.summary,
    "",
    "## 2. Scope",
    "",
    "| Fact | Value |",
    "|---|---|",
    ...n.technicalSummary.facts.map((f) => `| ${f.label} | ${f.value} |`),
    `| Components | ${a.blastRadius.components.join(", ") || "n/a"} |`,
    "",
    "## 3. Risk assessment",
    "",
    "| Dimension | Score | Level | Summary |",
    "|---|---|---|---|",
    `| Risk | ${a.risk.score}/100 | ${a.risk.level} | ${a.risk.summary} |`,
    `| Confidence | ${a.confidence.score}/100 | ${a.confidence.level} | ${a.confidence.summary} |`,
    `| Business impact | ${a.businessImpact.score}/100 | ${a.businessImpact.level} | ${a.businessImpact.summary} |`,
    `| Technical impact | ${a.technicalImpact.score}/100 | ${a.technicalImpact.level} | ${a.technicalImpact.summary} |`,
    `| Blast radius | ${a.blastRadius.score}/100 | ${a.blastRadius.level} | ${a.blastRadius.summary} |`,
    `| Rollback complexity | ${a.rollback.score}/100 | ${a.rollback.level} | ${a.rollback.summary} |`,
    "",
    "**Risk contributors**",
    "",
    "| # | Factor | Points | Evidence |",
    "|---|---|---|---|",
    ...n.riskContributors.map((c) => `| ${c.rank} | ${c.factor} | +${c.points} | ${c.evidence.slice(0, 4).map((e) => e.ref).join(", ") || "n/a"} |`),
    ...(n.mitigatingFactors.present.length ? ["", `**Mitigations:** ${n.mitigatingFactors.present.map((m) => `${m.factor} (${m.points})`).join("; ")}`] : []),
    ...(n.mitigatingFactors.gaps.length ? ["", "**Missing mitigations**", "", ...n.mitigatingFactors.gaps.map((g) => `- ${g}`)] : []),
    "",
    "## 4. Business impact",
    "",
    n.businessImpact.body,
    ...(n.businessImpact.controlAreas.length ? ["", "Control areas (indicative):", ...n.businessImpact.controlAreas.map((c) => `- ${c}`)] : []),
    "",
    "## 5. Implementation plan",
    "",
    `**Approach:** ${ds.approach}`,
    "",
    ...ds.rolloutSteps.map((s, i) => `${i + 1}. ${s}`),
    "",
    "**Monitor during rollout**",
    "",
    ...ds.monitoring.map((m) => `- ${m}`),
    "",
    "**Go / no-go criteria**",
    "",
    ...ds.goNoGo.map((g) => `- ${g}`),
    "",
    "## 6. Backout plan",
    "",
    `**Complexity:** ${rb.complexity} · **Estimated time to recover:** ${rb.estimatedTime}`,
    ...(rb.pointOfNoReturn ? ["", `**Point of no return:** ${rb.pointOfNoReturn}`] : []),
    "",
    "**Trigger a backout if**",
    "",
    ...rb.triggers.map((t) => `- ${t}`),
    "",
    "**Steps**",
    "",
    ...rb.steps.map((s, i) => `${i + 1}. ${s}`),
    "",
    "## 7. Pre-implementation checklist",
    "",
    ...(ds.preDeployment.length ? ds.preDeployment.map((c) => `- [ ] ${c}`) : ["- [ ] Standard pre-deployment checks"]),
    ...rb.prerequisites.map((p) => `- [ ] ${p}`),
    "",
    "## 8. Approvals",
    "",
    "| Role | Why required | Name | Decision | Date | Comment |",
    "|---|---|---|---|---|---|",
    ...ds.approvals.map((x) => {
      const d = ctx.governance?.approvals.find((g) => g.role === x.role);
      const decided = d && d.status !== "pending";
      return `| ${x.role} | ${x.reason} | ${decided ? d!.decidedBy ?? "" : ""} | ${d ? (d.status === "approved" ? "Approved" : d.status === "rejected" ? "**Rejected**" : "Pending") : ""} | ${decided && d!.decidedAt ? fmtDate(d!.decidedAt) : ""} | ${decided ? (d!.comment ?? "").replace(/\|/g, "/") : ""} |`;
    }),
    "",
    ctx.governance ? "_Decisions recorded in Release Steward against this assessment's input hash; see the audit log._" : "_To be completed by the approvers._",
    "",
    `## 8a. Policy gate: ${gateOf(ctx).gate.status}`,
    "",
    `_${gateOf(ctx).source === "default" ? "Evaluated against Release Steward's default policies." : "Evaluated against the organisation's policies in Release Steward."}_`,
    "",
    ...policyTable(gateOf(ctx).gate),
    "",
    "## 9. Control observations",
    "",
    "| Control | Status | Detail |",
    "|---|---|---|",
    ...n.auditNarrative.controls.map((c) => `| ${c.control} | ${c.status} | ${c.detail} |`),
    "",
    "## 10. Recommendation",
    "",
    `**${a.recommendation.decision}.** ${a.recommendation.summary}`,
    "",
    "The recommendation supports, and does not replace, the decision of the accountable approvers above.",
    "",
    `_${sourceLine(a)}_`,
  ].join("\n");
  return { markdown: md, html: htmlPage(`CAB packet: ${subjectOf(ctx)}`, markdownToHtml(md)) };
}
