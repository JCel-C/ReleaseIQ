import type { Assessment } from "../engine/types";
import type { GateResult } from "../governance/policies";

/**
 * Assessment Delivery: shared helpers.
 * Every format is a pure function of (Assessment, DeliveryContext). Nothing else is read,
 * so all formats agree with each other and with the stored assessment.
 */

export const DELIVERY_VERSION = "1.0.0";

export interface DeliveryContext {
  assessment: Assessment;
  repository: string; // "owner/repo"
  generatedAt: string; // ISO time the documents were produced (passed in, keeps rendering deterministic)
  links?: { pr?: string; release?: string; run?: string; app?: string };
  recipients?: string[]; // for the email
  /** Governance state at the time of delivery (policy gate + recorded approvals). Without it,
   *  documents show the gate under the default policies and an empty sign-off table. */
  governance?: DeliveryGovernance;
}

export interface DeliveryGovernance {
  gate: GateResult;
  approvals: { role: string; reason: string; status: string; decidedBy: string | null; decidedAt: string | null; comment: string | null }[];
  policySource: "organisation" | "default";
}

export interface DeliveredFile {
  path: string; // file name inside a pack / suggested download name
  mime: string;
  content: string | Uint8Array;
}

/** Stable, human-quotable reference shared by every format: RIQ-<first 8 of the input hash>. */
export const refId = (a: Assessment) => `RIQ-${a.inputHash.slice(0, 8).toUpperCase()}`;

/** One-line provenance carried by every document. */
export const sourceLine = (a: Assessment) =>
  `Source: Release Steward assessment ${refId(a)} · engine v${a.engineVersion} · narrative v${a.narrative.version} · input sha256:${a.inputHash}`;

export const subjectOf = (ctx: DeliveryContext) => `${ctx.repository} ${ctx.assessment.tagName}`;

export const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

export const DECISION_COLOR: Record<string, { fg: string; bg: string }> = {
  Approve: { fg: "#065f46", bg: "#ecfdf5" },
  "Approve with conditions": { fg: "#92400e", bg: "#fffbeb" },
  Delay: { fg: "#9a3412", bg: "#fff7ed" },
  Block: { fg: "#991b1b", bg: "#fef2f2" },
};

/** ITIL-style change class, derived from the assessment (and explained). */
export function changeClass(a: Assessment): { cls: "Standard" | "Normal" | "Emergency"; reason: string } {
  if (a.signals.hotfixes > 0) return { cls: "Emergency", reason: "Hotfix or urgent changes detected. Follow the emergency change procedure with retrospective approval." };
  if (a.risk.score < 30 && a.recommendation.decision === "Approve" && a.rollback.score < 25) return { cls: "Standard", reason: "Low risk, simple rollback and no conditions. Eligible for pre-approved standard change." };
  return { cls: "Normal", reason: `Risk ${a.risk.score}/100 and recommendation "${a.recommendation.decision}" require CAB review.` };
}

export const fmtDate = (iso: string) => iso.replace("T", " ").replace(/(\.\d+)?Z$/, " UTC");

/** Plain markdown → minimal, email/print-safe HTML (headings, lists, tables, bold, code, paragraphs). */
export function markdownToHtml(md: string): string {
  const inline = (s: string) =>
    escapeHtml(s)
      .replace(/`([^`]+)`/g, '<code style="font-family:Consolas,Menlo,monospace;background:#f1f5f9;padding:0 3px;border-radius:3px">$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/_([^_]+)_/g, "<em>$1</em>")
      .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" style="color:#0078d4">$1</a>');
  const out: string[] = [];
  const lines = md.split("\n");
  let i = 0;
  while (i < lines.length) {
    const l = lines[i];
    if (/^\s*$/.test(l)) { i++; continue; }
    const h = l.match(/^(#{1,4})\s+(.*)$/);
    if (h) { const n = h[1].length; out.push(`<h${n} style="font-family:Segoe UI,Arial,sans-serif;color:#0b1f3a;margin:${n === 1 ? "0 0 8px" : "20px 0 8px"}">${inline(h[2])}</h${n}>`); i++; continue; }
    if (l.startsWith("|")) {
      const rows: string[][] = [];
      while (i < lines.length && lines[i].startsWith("|")) {
        const cells = lines[i].replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
        if (!cells.every((c) => /^:?-{2,}:?$/.test(c))) rows.push(cells);
        i++;
      }
      out.push(`<table style="border-collapse:collapse;width:100%;font-size:13px;margin:8px 0">${rows.map((r, ri) => `<tr>${r.map((c) => (ri === 0 ? `<th style="text-align:left;border-bottom:2px solid #dce3eb;padding:6px 8px;color:#475569">${inline(c)}</th>` : `<td style="border-bottom:1px solid #eef2f6;padding:6px 8px;vertical-align:top">${inline(c)}</td>`)).join("")}</tr>`).join("")}</table>`);
      continue;
    }
    if (/^\s*(-|\d+\.)\s+/.test(l)) {
      const ordered = /^\s*\d+\./.test(l);
      const items: string[] = [];
      while (i < lines.length && /^\s*(-|\d+\.)\s+/.test(lines[i])) { items.push(lines[i].replace(/^\s*(-|\d+\.)\s+(\[ \]\s+)?/, (_m, _a, box) => (box ? "☐ " : ""))); i++; }
      const tag = ordered ? "ol" : "ul";
      out.push(`<${tag} style="margin:6px 0 6px 20px;padding:0">${items.map((it) => `<li style="margin:3px 0">${inline(it)}</li>`).join("")}</${tag}>`);
      continue;
    }
    if (l.startsWith("> ")) { out.push(`<blockquote style="margin:8px 0;padding:8px 12px;border-left:3px solid #00b7a8;background:#f6f8fa">${inline(l.slice(2))}</blockquote>`); i++; continue; }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|\||\s*(-|\d+\.)\s|> )/.test(lines[i])) { para.push(lines[i]); i++; }
    out.push(`<p style="margin:6px 0;line-height:1.5">${inline(para.join(" "))}</p>`);
  }
  return out.join("\n");
}

/** Wrap rendered HTML in a printable, standalone page. */
export function htmlPage(title: string, body: string): string {
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title>
<style>body{font-family:Segoe UI,Inter,Arial,sans-serif;color:#0f1b2d;max-width:860px;margin:32px auto;padding:0 24px;font-size:14px}@media print{body{margin:0;max-width:none}a{color:inherit}}</style>
</head><body>
${body}
</body></html>
`;
}
