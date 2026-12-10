"use client";

import { useEffect } from "react";

/**
 * Reports uncaught browser errors to /api/monitoring/errors (at most 5 per page load, no
 * duplicates). Nothing personal is sent: the message, the stack and the page path; the server
 * scrubs tokens and email addresses again before storing.
 */
export function ErrorReporter() {
  useEffect(() => {
    const seen = new Set<string>();
    const report = (message: string, stack?: string) => {
      if (!message || seen.size >= 5 || seen.has(message)) return;
      // Noise browsers raise that isn't a bug in Release Steward
      if (/ResizeObserver loop|Script error\.?$|extension:\/\//.test(message + (stack ?? ""))) return;
      seen.add(message);
      const body = JSON.stringify({ message: message.slice(0, 500), stack: stack?.slice(0, 4000), route: location.pathname });
      try {
        if (!navigator.sendBeacon?.("/api/monitoring/errors", new Blob([body], { type: "application/json" }))) {
          void fetch("/api/monitoring/errors", { method: "POST", body, headers: { "Content-Type": "application/json" }, keepalive: true }).catch(() => {});
        }
      } catch {
        /* never let reporting break the page */
      }
    };
    const onError = (e: ErrorEvent) => report(e.message, e.error instanceof Error ? e.error.stack : undefined);
    const onRejection = (e: PromiseRejectionEvent) => {
      const r = e.reason;
      report(r instanceof Error ? r.message : String(r), r instanceof Error ? r.stack : undefined);
    };
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);
  return null;
}
