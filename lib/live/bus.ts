import { EventEmitter } from "node:events";

/**
 * In-process event bus for real-time updates (one Node server, one SQLite DB).
 * Ingestion publishes; the SSE endpoint (/api/live) fans events out to signed-in browsers.
 * Kept on globalThis so Next.js route bundles and instrumentation share one instance.
 */

export type LiveEventType =
  | "sync.started"
  | "sync.completed"
  | "sync.failed"
  | "release.assessed"
  | "pr.assessed"
  | "pr.closed"
  | "webhook.received"
  | "governance.changed";

export interface LiveEvent {
  id: number;
  type: LiveEventType;
  at: string;
  /** Owner of the repository connection: events are only streamed to this user. */
  userId: number;
  repositoryId: number;
  repository: string;
  /** Short line for the toast, e.g. "PR #12 scored 34/100 · Approve with conditions". */
  title: string;
  detail?: string;
  href?: string;
  riskScore?: number;
  decision?: string;
}

interface BusState {
  emitter: EventEmitter;
  seq: number;
  recent: LiveEvent[];
}

const g = globalThis as unknown as { __releaseiqBus?: BusState };
const state: BusState = (g.__releaseiqBus ??= { emitter: new EventEmitter().setMaxListeners(1000), seq: 0, recent: [] });

export function publish(e: Omit<LiveEvent, "id" | "at"> & { at?: string }): LiveEvent {
  const event: LiveEvent = { ...e, id: ++state.seq, at: e.at ?? new Date().toISOString() };
  state.recent.push(event);
  if (state.recent.length > 200) state.recent.splice(0, state.recent.length - 200);
  state.emitter.emit("event", event);
  return event;
}

export function subscribe(fn: (e: LiveEvent) => void): () => void {
  state.emitter.on("event", fn);
  return () => state.emitter.off("event", fn);
}

/** Events after `sinceId` (for reconnecting clients, Last-Event-ID). */
export function recentEvents(sinceId = 0): LiveEvent[] {
  return state.recent.filter((e) => e.id > sinceId);
}
