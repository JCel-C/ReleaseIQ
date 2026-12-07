import { legalConfig } from "@/lib/legal";
import { publicUrl } from "@/lib/live/publicUrl";

export const dynamic = "force-dynamic";

// GET /.well-known/security.txt (RFC 9116): where to report vulnerabilities.
export async function GET() {
  const cfg = legalConfig();
  const base = publicUrl();
  const expires = new Date(Date.now() + 180 * 86400_000).toISOString().replace(/\.\d{3}Z$/, ".000Z");
  const lines = [
    cfg.securityEmail ? `Contact: mailto:${cfg.securityEmail}` : `Contact: ${base}/legal/security#disclosure`,
    `Expires: ${expires}`,
    `Policy: ${base}/legal/security#disclosure`,
    "Preferred-Languages: en",
    `Canonical: ${base}/.well-known/security.txt`,
  ];
  return new Response(`${lines.join("\n")}\n`, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
}
