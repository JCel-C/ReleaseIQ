import type { Release } from "../types";
import type { WorkItem } from "./connectors";
import { buildTree, type LinkedWork } from "./tree";

/**
 * Linked work for the Contoso Bank demo releases: each release's ticket keys (PAY-1182…) placed
 * under a feature and an epic, as a Jira connector would return them. Deterministic, browser-safe.
 */
const EPICS: Record<string, string> = {
  PAY: "Multi-currency payments",
  SEC: "Security hardening 2026",
  IAM: "Identity platform modernisation",
  WEB: "Checkout conversion",
  MON: "Pricing engine rebuild",
  DSC: "Search relevance",
  LED: "Ledger core re-platform",
  MOB: "Mobile app v5",
  PLT: "Notification reliability",
  DATA: "Finance reporting automation",
};
const BASE = "https://contoso.atlassian.net/browse/";

export function demoLinkedWork(r: Release): LinkedWork {
  const done = r.status === "Deployed" || r.status === "Rolled back";
  const items: WorkItem[] = [];
  const projects = [...new Set(r.tickets.map((t) => t.split("-")[0]))];
  for (const p of projects) {
    const epic = `${p}-1000`;
    const feature = `${p}-1001`;
    items.push({ kind: "jira", key: epic, type: "Epic", level: "epic", title: EPICS[p] ?? `${r.service} roadmap`, status: "In Progress", statusCategory: "doing", parentKey: null, url: BASE + epic, missing: false });
    items.push({ kind: "jira", key: feature, type: "Feature", level: "feature", title: `${r.name} ${r.version}`, status: done ? "Done" : "In Progress", statusCategory: done ? "done" : "doing", parentKey: epic, url: BASE + feature, missing: false });
  }
  r.tickets.forEach((t, i) => {
    const p = t.split("-")[0];
    const isBug = p === "SEC" || i % 4 === 3;
    const last = i === r.tickets.length - 1;
    items.push({
      kind: "jira",
      key: t,
      type: isBug ? "Bug" : "Story",
      level: isBug ? "bug" : "story",
      title: r.changes[i]?.title ?? `${r.name}: change ${i + 1}`,
      status: done || !last ? "Done" : "In Review",
      statusCategory: done || !last ? "done" : "doing",
      parentKey: `${p}-1001`,
      url: BASE + t,
      missing: false,
    });
  });
  // Every change references a ticket, except the last one when there are several (shows partial traceability)
  const pulls = r.changes.map((c, i) => ({ number: Number(c.id.replace(/\D/g, "")) || i + 1, title: c.title, refs: r.changes.length > 2 && i === r.changes.length - 1 ? [] : [r.tickets[i % r.tickets.length]] }));
  return {
    connectors: ["jira"],
    pulls,
    linkedPulls: pulls.filter((p) => p.refs.length).length,
    totalPulls: pulls.length,
    refs: r.tickets.map((key) => ({ kind: "jira" as const, key })),
    tree: buildTree(items, new Set(r.tickets.map((t) => `jira:${t}`))),
    unresolved: [],
  };
}
