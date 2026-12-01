/**
 * Find work item references in pull request titles, descriptions, branch names and commit messages.
 * Pure and deterministic. Works without any connector: a connector only adds titles, types,
 * statuses and the parent chain.
 *
 *   Jira          PAY-1182, [PAY-1182], feature/PAY-1182-retries, https://acme.atlassian.net/browse/PAY-1182
 *   Azure Boards  AB#1234 (GitHub ↔ Azure Boards syntax), https://dev.azure.com/acme/Payments/_workitems/edit/1234
 */

export type TrackerKind = "jira" | "azure";

export interface WorkItemRef {
  kind: TrackerKind;
  key: string; // "PAY-1182" or "1234"
}

/** Things shaped like Jira keys that aren't: standards, encodings, protocols, CVEs. */
const NOT_JIRA = new Set(["UTF", "SHA", "ISO", "IEC", "CVE", "CWE", "RFC", "HTTP", "TLS", "SSL", "AES", "RSA", "MD", "X", "PCI", "SOC", "GDPR", "NIST", "OWASP", "ES", "ECMA", "IPV", "MP", "H", "COVID", "WIP", "TODO", "FIXME", "PR", "V", "ARM", "UTC", "GMT", "SAST"]);

// Followed by a word boundary or "-words" (branch names like feature/PAY-123-retries), never by more digits.
const JIRA_KEY = /(?<![A-Za-z0-9_-])([A-Z][A-Z0-9_]{1,9})-([1-9]\d{0,6})(?![A-Za-z0-9]|-\d)/g;
const JIRA_URL = /https?:\/\/[^\s/]+\/browse\/([A-Z][A-Z0-9_]{1,9}-[1-9]\d{0,6})\b/g;
const AZURE_AB = /(?<![A-Za-z0-9])AB#([1-9]\d{0,8})\b/gi;
const AZURE_URL = /https?:\/\/(?:dev\.azure\.com\/[^\s/]+|[^\s/]+\.visualstudio\.com)\/[^\s]*?_workitems\/edit\/([1-9]\d{0,8})\b/g;

export interface RefOptions {
  /** Only these Jira project keys count (e.g. ["PAY", "SEC"]); empty = any key that isn't a known false positive. */
  jiraProjects?: string[];
}

export function extractRefs(text: string | null | undefined, o: RefOptions = {}): WorkItemRef[] {
  if (!text) return [];
  const out = new Map<string, WorkItemRef>();
  const projects = (o.jiraProjects ?? []).map((p) => p.toUpperCase());
  const addJira = (key: string) => {
    const project = key.split("-")[0];
    if (projects.length ? !projects.includes(project) : NOT_JIRA.has(project)) return;
    out.set(`jira:${key}`, { kind: "jira", key });
  };
  for (const m of text.matchAll(JIRA_URL)) addJira(m[1]);
  for (const m of text.matchAll(JIRA_KEY)) addJira(`${m[1]}-${m[2]}`);
  for (const m of text.matchAll(AZURE_AB)) out.set(`azure:${m[1]}`, { kind: "azure", key: m[1] });
  for (const m of text.matchAll(AZURE_URL)) out.set(`azure:${m[1]}`, { kind: "azure", key: m[1] });
  return [...out.values()];
}

/** All references across several texts (a PR's title + body + branch, its commits…), de-duplicated. */
export function refsIn(texts: (string | null | undefined)[], o: RefOptions = {}): WorkItemRef[] {
  const out = new Map<string, WorkItemRef>();
  for (const t of texts) for (const r of extractRefs(t, o)) out.set(`${r.kind}:${r.key}`, r);
  return [...out.values()];
}

// ------------------------------------------------------------------ hierarchy levels

export type WorkLevel = "epic" | "feature" | "story" | "task" | "bug" | "other";

/** Map a tracker's work item type name to a level in the hierarchy. */
export function levelOf(type: string): WorkLevel {
  const t = type.trim().toLowerCase();
  if (t === "epic" || t === "initiative" || t === "theme") return "epic";
  if (t === "feature" || t === "capability") return "feature";
  if (["story", "user story", "product backlog item", "requirement", "backlog item"].includes(t)) return "story";
  if (["task", "sub-task", "subtask", "technical task"].includes(t)) return "task";
  if (["bug", "defect", "incident", "issue"].includes(t)) return "bug";
  return "other";
}

export const LEVEL_ORDER: WorkLevel[] = ["epic", "feature", "story", "bug", "task", "other"];
