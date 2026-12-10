import { createHash } from "node:crypto";
import { renderMarkdown } from "../engine/narrative";
import type { Assessment } from "../engine/types";
import { DELIVERY_VERSION, refId, sourceLine, subjectOf, type DeliveryContext } from "./common";
import { gateOf, renderCabPacket, renderEmail, renderExecutiveBrief, renderPrComment } from "./formats";
import { createZip } from "./zip";

/** JSON with keys sorted at every level: stable bytes for hashing and diffing. */
export function canonicalJson(value: unknown, indent = 2): string {
  const sort = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(sort);
    if (v && typeof v === "object") return Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, sort((v as Record<string, unknown>)[k])]));
    return v;
  };
  return JSON.stringify(sort(value), null, indent) + "\n";
}

export const sha256 = (data: Uint8Array | string) => createHash("sha256").update(data).digest("hex");

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? "" : String(v);
  // Quote when needed; neutralise spreadsheet formula injection.
  const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
export const toCsv = (header: string[], rows: unknown[][]) => [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";

export function explanationsCsv(a: Assessment): string {
  return toCsv(
    ["dimension", "rule_key", "label", "points", "max_points", "rationale", "evidence"],
    a.explanations.map((e) => [e.dimension, e.key, e.label, e.points, e.maxPoints, e.rationale, e.evidence.map((x) => `${x.ref} ${x.title}`).join(" | ")]),
  );
}

export function controlsCsv(a: Assessment): string {
  return toCsv(
    ["control_id", "control", "status", "detail", "evidence"],
    a.narrative.auditNarrative.controls.map((c) => [c.id, c.control, c.status, c.detail, c.evidence.map((x) => `${x.ref} ${x.title}`).join(" | ")]),
  );
}

export function attributedCsv(a: Assessment): string {
  // Titles come from the evidence attached to explanations (the assessment is the only source).
  const titles = new Map<string, string>();
  for (const e of a.explanations) for (const ev of e.evidence) if (!titles.has(ev.ref)) titles.set(ev.ref, ev.title);
  const rows: unknown[][] = [
    ...a.attributed.pulls.map((n) => ["pull_request", `#${n}`, titles.get(`#${n}`) ?? ""]),
    ...a.attributed.commits.map((sha) => ["commit", sha, titles.get(sha.slice(0, 7)) ?? titles.get(sha) ?? ""]),
  ];
  return toCsv(["kind", "ref", "title"], rows);
}

export function policyCsv(ctx: DeliveryContext): string {
  const { gate, source } = gateOf(ctx);
  return toCsv(["policy_key", "policy", "category", "mode", "status", "outcome", "detail", "policy_source"], gate.results.map((r) => [r.key, r.name, r.category, r.mode, r.status, r.outcome, r.detail, source]));
}

export interface EvidencePack {
  fileName: string;
  zip: Uint8Array;
  manifest: Manifest;
}

export interface Manifest {
  reference: string;
  subject: string;
  repository: string;
  tag: string;
  decision: string;
  policyGate: string;
  riskScore: number;
  engineVersion: string;
  narrativeVersion: string;
  deliveryVersion: string;
  inputHash: string;
  assessmentSha256: string;
  generatedAt: string;
  files: { path: string; bytes: number; sha256: string; description: string }[];
}

export function buildEvidencePack(ctx: DeliveryContext): EvidencePack {
  const a = ctx.assessment;
  const enc = new TextEncoder();
  const brief = renderExecutiveBrief(ctx);
  const cab = renderCabPacket(ctx);
  const email = renderEmail(ctx);
  const assessmentJson = canonicalJson(a);

  const docs: { path: string; content: string; description: string }[] = [
    { path: "assessment.json", content: assessmentJson, description: "The assessment: the source of truth every other file is rendered from" },
    { path: "explanations.csv", content: explanationsCsv(a), description: "Every scoring rule that fired, with points, rationale and evidence" },
    { path: "controls.csv", content: controlsCsv(a), description: "Control observations (change management, segregation, testing, rollback…)" },
    { path: "attributed-changes.csv", content: attributedCsv(a), description: "Pull requests and commits attributed to this release" },
    { path: "narrative.md", content: renderMarkdown(a.narrative, { repository: ctx.repository, tag: a.tagName, engineVersion: a.engineVersion, inputHash: a.inputHash }) + "\n", description: "Risk Explanation v2: full eight-section narrative" },
    { path: "executive-brief.md", content: brief.markdown + "\n", description: "One-page executive brief" },
    { path: "executive-brief.html", content: brief.html, description: "Executive brief, printable" },
    { path: "cab-packet.md", content: cab.markdown + "\n", description: "Change Advisory Board packet" },
    { path: "cab-packet.html", content: cab.html, description: "CAB packet, printable" },
    { path: "email-summary.eml", content: email.eml, description: "Email summary (open in Outlook / Mail)" },
    { path: "pr-comment.md", content: renderPrComment(ctx) + "\n", description: "Pull request comment" },
    { path: "policy-results.csv", content: policyCsv(ctx), description: `Policy gate (${gateOf(ctx).gate.status}) and the result of every policy` },
    ...(ctx.governance
      ? [
          { path: "approvals.csv", content: toCsv(["role", "reason", "status", "decided_by", "decided_at", "comment"], ctx.governance.approvals.map((x) => [x.role, x.reason, x.status, x.decidedBy, x.decidedAt, x.comment])), description: "Approval requests and decisions for this assessment" },
          { path: "governance.json", content: canonicalJson(ctx.governance), description: "Governance state at delivery: policy gate and approvals" },
        ]
      : []),
  ];

  const files = docs.map((d) => {
    const data = enc.encode(d.content);
    return { path: d.path, data, bytes: data.length, sha256: sha256(data), description: d.description };
  });

  const manifest: Manifest = {
    reference: refId(a),
    subject: subjectOf(ctx),
    repository: ctx.repository,
    tag: a.tagName,
    decision: a.recommendation.decision,
    policyGate: gateOf(ctx).gate.status,
    riskScore: a.risk.score,
    engineVersion: a.engineVersion,
    narrativeVersion: a.narrative.version,
    deliveryVersion: DELIVERY_VERSION,
    inputHash: a.inputHash,
    assessmentSha256: files[0].sha256,
    generatedAt: ctx.generatedAt,
    files: files.map(({ path, bytes, sha256, description }) => ({ path, bytes, sha256, description })),
  };
  const manifestJson = canonicalJson(manifest);

  const readme = [
    `# Audit evidence pack: ${subjectOf(ctx)}`,
    "",
    `Reference **${refId(a)}** · decision **${a.recommendation.decision}** · risk **${a.risk.score}/100** · generated ${ctx.generatedAt}`,
    "",
    "## What this is",
    "",
    "A self-contained record of how Release Steward assessed this change. `assessment.json` is the source of truth; every other document in this pack was rendered from it and from nothing else, so all of them state the same scores, decision and reference.",
    "",
    "## How to verify",
    "",
    "1. Check each file against `manifest.json`: `sha256sum <file>` (Linux/macOS) or `Get-FileHash <file> -Algorithm SHA256` (Windows) must match its `sha256`.",
    "2. `manifest.json` itself is hashed in `manifest.sha256`.",
    `3. To reproduce the assessment, re-run Release Steward engine v${a.engineVersion} on the same imported inputs: it must produce input hash \`${a.inputHash}\` and the same scores. The engine is deterministic and contains no model calls.`,
    "",
    "## Contents",
    "",
    "| File | Description | SHA-256 |",
    "|---|---|---|",
    ...manifest.files.map((f) => `| ${f.path} | ${f.description} | \`${f.sha256.slice(0, 16)}…\` |`),
    "| manifest.json | File hashes, versions and input hash | see manifest.sha256 |",
    "",
    `_${sourceLine(a)}_`,
    "",
  ].join("\n");

  const entries = [
    { path: "README.md", data: enc.encode(readme) },
    ...files.map((f) => ({ path: f.path, data: f.data })),
    { path: "manifest.json", data: enc.encode(manifestJson) },
    { path: "manifest.sha256", data: enc.encode(`${sha256(manifestJson)}  manifest.json\n`) },
  ];
  const slug = `${ctx.repository.replace(/[^\w.-]+/g, "-")}-${a.tagName.replace(/[^\w.-]+/g, "-")}`;
  return { fileName: `releasesteward-evidence-${slug}-${refId(a)}.zip`, zip: createZip(entries, ctx.generatedAt), manifest };
}
