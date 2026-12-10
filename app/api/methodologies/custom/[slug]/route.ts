import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { archiveCustom, getCustom, MethodologyError, usageOf, versionsOf } from "@/lib/methodology/custom";
import { toJson, toYaml } from "@/lib/methodology/schema";
import { error, json, withAdmin, withUser } from "@/lib/server/http";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ slug: string }> };

// GET /api/methodologies/custom/:slug[?version=N][&format=yaml|json] → a version with its history, or the file to download
export const GET = withUser(async (user, req: Request, { params }: Ctx) => {
  const slug = (await params).slug;
  const q = new URL(req.url).searchParams;
  const version = Number(q.get("version")) || undefined;
  const db = getDb();
  const c = getCustom(db, user.id, slug, version);
  if (!c) return error("Methodology not found", 404);
  const format = q.get("format");
  if (format === "yaml" || format === "json") {
    const body = format === "yaml" ? `# ${c.definition.name}, version ${c.version} (exported from Release Steward)\n${toYaml(c.definition)}` : toJson(c.definition);
    return new NextResponse(body, { headers: { "Content-Type": format === "yaml" ? "application/yaml; charset=utf-8" : "application/json", "Content-Disposition": `attachment; filename="${slug}-v${c.version}.${format === "yaml" ? "yml" : "json"}"`, "Cache-Control": "no-store" } });
  }
  return json({ methodology: c, versions: versionsOf(db, user.id, slug), usage: usageOf(db, user.id, c.id) });
});

// DELETE /api/methodologies/custom/:slug → archive (refused while in use; history kept) (admins)
export const DELETE = withAdmin(async (user, _req: Request, { params }: Ctx) => {
  try {
    archiveCustom(getDb(), user.id, user.login, (await params).slug);
    return json({ ok: true });
  } catch (e) {
    if (e instanceof MethodologyError) return error(e.message, e.status);
    throw e;
  }
});
