import { FORMAT_OUTPUTS, FORMATS, refId, renderFormat, type DeliveryContext, type DeliveryFormat } from "../delivery";
import type { DatabaseSync } from "node:sqlite";
import { audit } from "../governance/audit";
import { error, json } from "./http";

/**
 * Shared HTTP handling for Assessment Delivery endpoints (releases and PR candidates).
 * ?format=…&as=…&to=…&download=1. Without ?format, lists what is available.
 */
export function deliveryResponse(
  req: Request,
  ctx: DeliveryContext,
  meta: { base: string; documentSha256?: string; assessedAt: string; audit?: { db: DatabaseSync; userId: number; actor: string; repositoryId: number; subject: string } },
): Response {
  const url = new URL(req.url);
  const format = url.searchParams.get("format") as DeliveryFormat | null;
  const a = ctx.assessment;
  if (!format) {
    return json({
      reference: refId(a),
      engineVersion: a.engineVersion,
      inputHash: a.inputHash,
      documentSha256: meta.documentSha256 ?? null,
      assessedAt: meta.assessedAt,
      formats: FORMATS.map((f) => ({ format: f, outputs: FORMAT_OUTPUTS[f], href: `${meta.base}?format=${f}` })),
    });
  }
  if (!FORMATS.includes(format)) return error(`Unknown format. Use one of: ${FORMATS.join(", ")}`, 400);
  const recipients = (url.searchParams.get("to") ?? "").split(",").map((s) => s.trim()).filter((s) => /^[^\s@<>,]+@[^\s@<>,]+$/.test(s));
  let file;
  try {
    file = renderFormat({ ...ctx, recipients }, format, url.searchParams.get("as") ?? undefined);
  } catch (e) {
    return error((e as Error).message, 400);
  }
  if (meta.audit) {
    const m = meta.audit;
    audit(m.db, { userId: m.userId, actor: m.actor, action: "document.downloaded", repositoryId: m.repositoryId, subject: m.subject, summary: `Downloaded ${file.path}`, details: { format, inputHash: a.inputHash, policyGate: ctx.governance?.gate.status ?? null } });
  }
  const disposition = url.searchParams.get("download") || /zip|rfc822/.test(file.mime) ? "attachment" : "inline";
  const body = typeof file.content === "string" ? file.content : new Uint8Array(file.content);
  return new Response(body, {
    headers: {
      "Content-Type": file.mime,
      "Content-Disposition": `${disposition}; filename="${file.path}"`,
      "Cache-Control": "no-store",
      "X-ReleaseIQ-Input-Hash": a.inputHash,
      ...(meta.documentSha256 ? { "X-ReleaseIQ-Document-Sha256": meta.documentSha256 } : {}),
    },
  });
}
