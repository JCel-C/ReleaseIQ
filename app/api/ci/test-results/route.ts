import { getDb } from "@/lib/db";
import { syncRepository } from "@/lib/live/sync";
import { captureError } from "@/lib/monitoring/capture";
import { orgState } from "@/lib/org";
import { error, json } from "@/lib/server/http";
import { rateLimited } from "@/lib/server/rateLimit";
import { authenticateUpload, ingestReport, MAX_REPORT_BYTES, UploadError } from "@/lib/testresults/store";

export const runtime = "nodejs";

/**
 * POST /api/ci/test-results?repository=owner/name&sha=<full commit sha>&suite=unit[&format=auto|junit|cobertura|jacoco|lcov|istanbul][&run_url=https://…]
 * Authorization: Bearer riq_up_…   Body: the report file (JUnit XML, Cobertura/JaCoCo XML, LCOV, coverage-summary.json).
 * Called from CI (docs/TEST_RESULTS.md). Stores the numbers, then re-scores the change in the background.
 */
export async function POST(req: Request) {
  const limited = rateLimited(req, "testUpload");
  if (limited) return limited;
  const db = getDb();
  const auth = authenticateUpload(db, req.headers.get("authorization"));
  if (!auth) return error("Send a valid upload token: Authorization: Bearer riq_up_… (Connectors → Test results).", 401);
  const org = orgState(db, auth.userId);
  if (org?.state.readOnly) return error(org.state.reason ?? "The organisation is read-only.", 402, { readOnly: true });
  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > MAX_REPORT_BYTES) return error("The report is larger than 10 MB.", 413);
  const url = new URL(req.url);
  const q = (k: string) => url.searchParams.get(k);
  try {
    const body = await req.text();
    const r = ingestReport(db, auth, { repository: q("repository") ?? "", sha: q("sha") ?? "", suite: q("suite"), format: q("format"), runUrl: q("run_url"), body });
    // Re-score releases and the PRs on this commit; never fails the upload.
    void syncRepository(r.repositoryId, { reason: "tests", prNumbers: r.prNumbers }, db).catch((e) => captureError(e, { source: "server", route: "POST /api/ci/test-results (re-score)" }));
    return json({ ok: true, report: r }, 201);
  } catch (e) {
    if (e instanceof UploadError) return error(e.message, e.status);
    captureError(e, { source: "server", route: "POST /api/ci/test-results" });
    return error("Couldn't store the report", 500);
  }
}
