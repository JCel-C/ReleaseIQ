import type { DeliveredFile, DeliveryContext } from "./common";
import { refId } from "./common";
import { buildEvidencePack } from "./evidence";
import { renderCabPacket, renderEmail, renderExecutiveBrief, renderPrComment } from "./formats";

export * from "./common";
export * from "./formats";
export { buildEvidencePack, canonicalJson, sha256, toCsv, type EvidencePack, type Manifest } from "./evidence";
export { createZip, readZip, crc32 } from "./zip";

export const FORMATS = ["pr-comment", "email", "executive-brief", "cab-packet", "evidence-pack"] as const;
export type DeliveryFormat = (typeof FORMATS)[number];

/** Default + allowed output encodings per format. */
export const FORMAT_OUTPUTS: Record<DeliveryFormat, string[]> = {
  "pr-comment": ["md"],
  email: ["eml", "html", "txt", "json"],
  "executive-brief": ["html", "md"],
  "cab-packet": ["html", "md"],
  "evidence-pack": ["zip", "json"],
};

const MIME: Record<string, string> = {
  md: "text/markdown; charset=utf-8",
  html: "text/html; charset=utf-8",
  txt: "text/plain; charset=utf-8",
  eml: "message/rfc822",
  json: "application/json; charset=utf-8",
  zip: "application/zip",
};

/** Render one format in one encoding. Every branch reads only ctx (the assessment). */
export function renderFormat(ctx: DeliveryContext, format: DeliveryFormat, as?: string): DeliveredFile {
  const out = as ?? FORMAT_OUTPUTS[format][0];
  if (!FORMAT_OUTPUTS[format].includes(out)) throw new Error(`Format ${format} cannot be delivered as ${out}. Use one of: ${FORMAT_OUTPUTS[format].join(", ")}`);
  const base = `releasesteward-${format}-${refId(ctx.assessment)}`;
  const file = (content: string | Uint8Array, ext = out): DeliveredFile => ({ path: `${base}.${ext}`, mime: MIME[ext], content });
  switch (format) {
    case "pr-comment":
      return file(renderPrComment(ctx));
    case "email": {
      const e = renderEmail(ctx);
      return out === "eml" ? file(e.eml) : out === "html" ? file(e.html) : out === "txt" ? file(e.text) : file(JSON.stringify(e, null, 2));
    }
    case "executive-brief": {
      const b = renderExecutiveBrief(ctx);
      return file(out === "md" ? b.markdown : b.html);
    }
    case "cab-packet": {
      const c = renderCabPacket(ctx);
      return file(out === "md" ? c.markdown : c.html);
    }
    case "evidence-pack": {
      const p = buildEvidencePack(ctx);
      return out === "json" ? file(JSON.stringify(p.manifest, null, 2)) : { path: p.fileName, mime: MIME.zip, content: p.zip };
    }
  }
}

/** Every deliverable for one assessment (what the GitHub Action uploads). */
export function renderAll(ctx: DeliveryContext): DeliveredFile[] {
  const e = renderEmail(ctx);
  const b = renderExecutiveBrief(ctx);
  const c = renderCabPacket(ctx);
  const pack = buildEvidencePack(ctx);
  const md = MIME.md, html = MIME.html;
  return [
    { path: "pr-comment.md", mime: md, content: renderPrComment(ctx) },
    { path: "email-summary.eml", mime: MIME.eml, content: e.eml },
    { path: "email-summary.html", mime: html, content: e.html },
    { path: "executive-brief.html", mime: html, content: b.html },
    { path: "executive-brief.md", mime: md, content: b.markdown },
    { path: "cab-packet.html", mime: html, content: c.html },
    { path: "cab-packet.md", mime: md, content: c.markdown },
    { path: pack.fileName, mime: MIME.zip, content: pack.zip },
  ];
}
