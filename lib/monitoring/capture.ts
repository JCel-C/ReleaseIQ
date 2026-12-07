import { getDb } from "../db";
import { publicUrl } from "../live/publicUrl";
import { sendAlert } from "./alerts";
import { recordError, type ErrorSource } from "./errors";

/**
 * Record an error and alert on the first occurrence (or when a resolved one comes back).
 * Safe to call from anywhere: it never throws and never waits for the alert.
 */
export function captureError(err: unknown, ctx: { source?: ErrorSource; route?: string | null } = {}): void {
  try {
    const e = err instanceof Error ? err : new Error(typeof err === "string" ? err : JSON.stringify(err));
    const db = getDb();
    const r = recordError(db, { source: ctx.source ?? "server", message: e.message || e.name, stack: e.stack, route: ctx.route });
    if (r.isNew || r.reopened) {
      const where = r.group.route ? ` on ${r.group.route}` : "";
      void sendAlert(db, {
        key: `error:${r.group.fingerprint}`,
        severity: "warning",
        title: `${r.reopened ? "Error is back" : "New error"} (${r.group.source})${where}`,
        text: r.group.message,
        url: consoleUrl(),
      });
    }
  } catch (inner) {
    console.error("[releaseiq] could not record an error", inner);
  }
}

export function consoleUrl(): string | null {
  const url = publicUrl();
  return url.startsWith("https://") ? `${url}/platform#monitoring` : null;
}
