import { getDb } from "@/lib/db";
import { DemoRequestError, saveDemoRequest, validateDemoRequest } from "@/lib/demoRequests";
import { error, json } from "@/lib/server/http";
import { rateLimited } from "@/lib/server/rateLimit";
import { sendDemoRequestEmails } from "@/lib/demoMail";
import { captureError } from "@/lib/monitoring/capture";
import { publicUrl } from "@/lib/live/publicUrl";

export const runtime = "nodejs";

// POST /api/demo-requests { name, email, company, role?, teamSize?, interests?, message?, source? }
// Public (the home page's "Request a demo"). A filled-in hidden "website" field means a bot: we
// answer as if it worked and store nothing.
export async function POST(req: Request) {
  const limited = rateLimited(req, "demo");
  if (limited) return limited;
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return error("Send your details as JSON");
  if (typeof body.website === "string" && body.website.trim()) return json({ ok: true }, 201);
  const v = validateDemoRequest(body);
  if (!v.ok) return error("Please check the highlighted fields", 400, { errors: v.errors });
  try {
    const r = saveDemoRequest(getDb(), v.value);
    // Email the team and thank the person, without making them wait. Failures go to monitoring;
    // the request is saved and shows in the platform console either way.
    void sendDemoRequestEmails(r, { appUrl: publicUrl() })
      .then((m) => { for (const e of m.errors) captureError(new Error(`Demo request email ${e}`), { source: "server", route: "/api/demo-requests" }); })
      .catch((e) => captureError(e, { source: "server", route: "/api/demo-requests" }));
    return json({ ok: true, id: r.id }, 201);
  } catch (e) {
    if (e instanceof DemoRequestError) return error(e.message, e.status);
    throw e;
  }
}
