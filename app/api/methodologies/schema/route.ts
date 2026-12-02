import { NextResponse } from "next/server";
import { definitionJsonSchema } from "@/lib/methodology/schema";

export const runtime = "nodejs";

// GET /api/methodologies/schema → JSON Schema for authoring methodology files in an editor (no sign-in needed)
export async function GET() {
  return NextResponse.json(definitionJsonSchema(), { headers: { "Cache-Control": "public, max-age=3600" } });
}
