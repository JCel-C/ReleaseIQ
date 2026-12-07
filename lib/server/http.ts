import { NextResponse } from "next/server";
import { GitHubError } from "./github";
import type { Viewer } from "../team";
import { currentViewer } from "./session";
import { getDb } from "../db";
import { orgState } from "../org";
import { captureError } from "../monitoring/capture";

/** Changes still allowed when an organisation is read-only (trial over, subscription lapsed or suspended): paying is one of them. */
const READ_ONLY_ALLOWED = [/^\/api\/auth\//, /^\/api\/org(\/|$)/, /^\/api\/billing\//, /^\/api\/platform(\/|$)/, /^\/api\/repo-scope$/, /^\/api\/legal\//, /^\/api\/notifications/, /^\/api\/team\/\d+\/reset-mfa$/];

export function json<T>(data: T, status = 200) {
  return NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

export function error(message: string, status = 400, extra?: Record<string, unknown>) {
  return json({ error: message, ...extra }, status);
}

/**
 * Wrap a route handler: requires a signed-in user and maps errors to JSON.
 * `user.id` is the workspace to scope queries to (the owner's id for team members);
 * `user.login` is the person acting, for audit; `user.personId` is their own id.
 */
export function withUser<A extends unknown[]>(handler: (user: Viewer, ...args: A) => Promise<Response>, o: { background?: boolean } = {}) {
  return async (...args: A): Promise<Response> => {
    try {
      const user = await currentViewer({ touch: !o.background }); // background polling doesn't count as activity
      if (!user) return error("Not signed in", 401);
      const req = args[0] instanceof Request ? args[0] : null;
      if (req && req.method !== "GET" && req.method !== "HEAD" && !READ_ONLY_ALLOWED.some((r) => r.test(new URL(req.url).pathname))) {
        const s = orgState(getDb(), user.id);
        if (s?.state.readOnly) return error(s.state.reason!, 402, { readOnly: true });
      }
      return await handler(user, ...args);
    } catch (e) {
      if (e instanceof GitHubError) return error(e.message, e.status === 401 ? 401 : 502, { github: true, rateLimitResetAt: e.rateLimitResetAt });
      console.error("[releaseiq]", e);
      const req = args[0] instanceof Request ? args[0] : null;
      captureError(e, { source: "server", route: req ? `${req.method} ${new URL(req.url).pathname}` : null });
      return error(e instanceof Error ? e.message : "Unexpected error", 500);
    }
  };
}

/** Like withUser, for actions only workspace admins may take (repositories, policies, team). */
export function withAdmin<A extends unknown[]>(handler: (user: Viewer, ...args: A) => Promise<Response>) {
  return withUser<A>(async (user, ...args) => (user.admin ? handler(user, ...args) : error("Only a workspace admin can do this. Ask the owner or an admin.", 403)));
}

export function parseId(raw: string): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}
