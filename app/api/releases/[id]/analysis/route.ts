import { NextResponse } from "next/server";
import { analyze } from "@/lib/ai";
import { getRelease } from "@/lib/data";

// GET /api/releases/:id/analysis
// The integration seam for CI/CD: a pipeline step calls this and fails the
// deploy when the recommendation is "Block".
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const release = getRelease((await params).id);
  if (!release) return NextResponse.json({ error: "Release not found" }, { status: 404 });
  const a = analyze(release);
  return NextResponse.json({
    releaseId: release.id,
    score: a.risk.score,
    level: a.risk.level,
    recommendation: a.recommendation,
    confidence: a.confidence,
    conditions: a.conditions,
    factors: a.risk.factors,
    gate: a.recommendation === "Block" ? "fail" : "pass",
  });
}
