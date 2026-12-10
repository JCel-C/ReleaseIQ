import { NextResponse } from "next/server";
import { BUILTIN_DEFS } from "@/lib/methodology";
import { toJson, toYaml } from "@/lib/methodology/schema";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

// GET /api/methodologies/template/:id[?format=yaml|json] → a built-in methodology as a starting point for your own
export async function GET(req: Request, { params }: Ctx) {
  const id = (await params).id;
  const def = BUILTIN_DEFS.find((d) => d.id === id);
  if (!def) return NextResponse.json({ error: "No such template" }, { status: 404 });
  const copy = { ...def, id: `${def.id}-custom`, name: `${def.name} (our version)` };
  const yaml = new URL(req.url).searchParams.get("format") !== "json";
  return new NextResponse(yaml ? `# Based on Release Steward's ${def.name}. Change the id, name and practices to match how you work.\n${toYaml(copy)}` : toJson(copy), { headers: { "Content-Type": yaml ? "application/yaml; charset=utf-8" : "application/json", "Cache-Control": "public, max-age=3600" } });
}
