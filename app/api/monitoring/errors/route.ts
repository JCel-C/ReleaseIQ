import { captureError } from "@/lib/monitoring/capture";
import { rateLimited } from "@/lib/server/rateLimit";

export const runtime = "nodejs";

// POST /api/monitoring/errors { message, stack?, route? } ← browsers (components/monitoring/ErrorReporter).
// Public, so visitors' errors count too; rate limited and size-capped. Always answers 204.
export async function POST(req: Request) {
  const limited = rateLimited(req, "clientError");
  if (limited) return limited;
  const raw = await req.text().catch(() => "");
  if (raw.length > 16_000) return new Response(null, { status: 413 });
  let body: { message?: unknown; stack?: unknown; route?: unknown } = {};
  try {
    body = JSON.parse(raw);
  } catch {
    return new Response(null, { status: 400 });
  }
  if (typeof body.message !== "string" || !body.message.trim()) return new Response(null, { status: 400 });
  const err = new Error(body.message.slice(0, 500));
  err.stack = typeof body.stack === "string" ? body.stack.slice(0, 4000) : `Error: ${err.message}`;
  captureError(err, { source: "client", route: typeof body.route === "string" ? body.route.slice(0, 300) : null });
  return new Response(null, { status: 204 });
}
