import type { WorkItem } from "./connectors";
import { LEVEL_ORDER, type TrackerKind, type WorkItemRef } from "./refs";

/** Linked work view model and tree building. No database imports, so demo screens can use it in the browser. */

export interface LinkedPull {
  number: number;
  title: string;
  refs: string[]; // "PAY-1182", "AB#1234"
}

export interface WorkNode extends WorkItem {
  referenced: boolean; // referenced directly by this change (not just an ancestor)
  children: WorkNode[];
}

export interface LinkedWork {
  connectors: TrackerKind[];
  pulls: LinkedPull[];
  linkedPulls: number;
  totalPulls: number;
  refs: WorkItemRef[];
  tree: WorkNode[];
  /** Referenced but not resolved: no connector for that tracker, not fetched yet, or not found. */
  unresolved: { ref: WorkItemRef; reason: "no connector" | "not fetched yet" | "not found" }[];
}

/** Items into a forest: roots are items whose parent isn't in the set (usually epics). */
export function buildTree(items: WorkItem[], direct: Set<string>): WorkNode[] {
  const nodes = new Map<string, WorkNode>();
  for (const w of items) if (!w.missing) nodes.set(`${w.kind}:${w.key}`, { ...w, referenced: direct.has(`${w.kind}:${w.key}`), children: [] });
  const roots: WorkNode[] = [];
  for (const n of nodes.values()) {
    const parent = n.parentKey ? nodes.get(`${n.kind}:${n.parentKey}`) : undefined;
    (parent ? parent.children : roots).push(n);
  }
  const order = (a: WorkNode, b: WorkNode) => LEVEL_ORDER.indexOf(a.level) - LEVEL_ORDER.indexOf(b.level) || a.key.localeCompare(b.key, undefined, { numeric: true });
  const sort = (list: WorkNode[]) => {
    list.sort(order);
    for (const n of list) sort(n.children);
  };
  sort(roots);
  return roots;
}
