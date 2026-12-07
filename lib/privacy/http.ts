import type { DatabaseSync } from "node:sqlite";
import { NextResponse } from "next/server";
import { error } from "../server/http";
import { exportOrganisation, PrivacyError } from ".";

/** The export as a file download. */
export function zipResponse(db: DatabaseSync, ownerId: number, actor: string): Response {
  const r = exportOrganisation(db, ownerId, actor);
  return new NextResponse(Buffer.from(r.zip), {
    headers: { "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="${r.filename}"`, "Cache-Control": "no-store" },
  });
}

/** Map PrivacyError to a JSON error; rethrow anything else. */
export async function privacyErrors(fn: () => Promise<Response> | Response): Promise<Response> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof PrivacyError) return error(e.message, e.status);
    throw e;
  }
}

/** The owner user id of an organisation, or null. */
export const ownerOfOrg = (db: DatabaseSync, orgId: number) => (db.prepare(`SELECT owner_user_id FROM organizations WHERE id = ?`).get(orgId) as unknown as { owner_user_id: number } | undefined)?.owner_user_id ?? null;
