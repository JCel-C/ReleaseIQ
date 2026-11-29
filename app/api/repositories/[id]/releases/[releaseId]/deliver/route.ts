import { FORMAT_OUTPUTS, FORMATS, renderFormat, type DeliveryFormat } from "@/lib/delivery";
import { loadAssessmentDocument } from "@/lib/engine";
import { githubConfig } from "@/lib/server/config";
import { error, json, withUser } from "@/lib/server/http";
import { ownedRelease, type ReleaseCtx } from "../_shared";

export const runtime = "nodejs";

// GET /api/repositories/:id/releases/:releaseId/deliver
//   → lists the formats available for this release's assessment
//   ?format=pr-comment|email|executive-brief|cab-packet|evidence-pack
//   &as=md|html|txt|eml|json|zip   (optional; defaults per format)
//   &to=a@x.com,b@y.com             (email only: recipients for the .eml)
//   &download=1                     (attachment instead of inline)
//
// Every format is rendered from the stored assessment document only, and is stamped with the
// document's creation time, so the same assessment always yields byte-identical files.
export const GET = withUser(async (user, req: Request, { params }: ReleaseCtx) => {
  const owned = await ownedRelease(user.id, params);
  if (!owned) return error("Release not found", 404);
  const { db, repositoryId, releaseId } = owned;

  const doc = loadAssessmentDocument(db, repositoryId, releaseId);
  if (!doc) return error("Release not found", 404);

  const url = new URL(req.url);
  const format = url.searchParams.get("format") as DeliveryFormat | null;
  const base = `/api/repositories/${repositoryId}/releases/${releaseId}/deliver`;
  if (!format) {
    return json({
      reference: `RIQ-${doc.assessment.inputHash.slice(0, 8).toUpperCase()}`,
      engineVersion: doc.assessment.engineVersion,
      inputHash: doc.assessment.inputHash,
      documentSha256: doc.contentSha256,
      assessedAt: doc.createdAt,
      formats: FORMATS.map((f) => ({ format: f, outputs: FORMAT_OUTPUTS[f], href: `${base}?format=${f}` })),
    });
  }
  if (!FORMATS.includes(format)) return error(`Unknown format. Use one of: ${FORMATS.join(", ")}`, 400);

  const rel = db.prepare(`SELECT html_url FROM releases WHERE id = ?`).get(releaseId) as unknown as { html_url: string } | undefined;
  const recipients = (url.searchParams.get("to") ?? "").split(",").map((s) => s.trim()).filter((s) => /^[^\s@<>,]+@[^\s@<>,]+$/.test(s));

  let file;
  try {
    file = renderFormat(
      {
        assessment: doc.assessment,
        repository: doc.repository,
        generatedAt: doc.createdAt,
        links: { release: rel?.html_url, app: `${githubConfig().appUrl}/releases/${releaseId}` },
        recipients,
      },
      format,
      url.searchParams.get("as") ?? undefined,
    );
  } catch (e) {
    return error((e as Error).message, 400);
  }

  const disposition = url.searchParams.get("download") || /zip|rfc822/.test(file.mime) ? "attachment" : "inline";
  const body = typeof file.content === "string" ? file.content : new Uint8Array(file.content);
  return new Response(body, {
    headers: {
      "Content-Type": file.mime,
      "Content-Disposition": `${disposition}; filename="${file.path}"`,
      "Cache-Control": "no-store",
      "X-ReleaseIQ-Input-Hash": doc.assessment.inputHash,
      "X-ReleaseIQ-Document-Sha256": doc.contentSha256,
    },
  });
});
