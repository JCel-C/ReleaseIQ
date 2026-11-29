import { NextResponse } from "next/server";
import type { UserRow } from "../db/queries";
import { GitHubError } from "./github";
import { currentUser } from "./session";

export function json<T>(data: T, status = 200) {
  return NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

export function error(message: string, status = 400, extra?: Record<string, unknown>) {
  return json({ error: message, ...extra }, status);
}

/** Wrap a route handler: requires a signed-in user and maps errors to JSON. */
export function withUser<A extends unknown[]>(handler: (user: UserRow, ...args: A) => Promise<Response>) {
  return async (...args: A): Promise<Response> => {
    try {
      const user = await currentUser();
      if (!user) return error("Not signed in", 401);
      return await handler(user, ...args);
    } catch (e) {
      if (e instanceof GitHubError) return error(e.message, e.status === 401 ? 401 : 502, { github: true, rateLimitResetAt: e.rateLimitResetAt });
      console.error("[releaseiq]", e);
      return error(e instanceof Error ? e.message : "Unexpected error", 500);
    }
  };
}

export function parseId(raw: string): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}
