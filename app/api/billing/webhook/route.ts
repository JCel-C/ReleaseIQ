import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { handleStripeEvent, type StripeEvent } from "@/lib/billing";
import { stripeConfig, verifyStripeSignature } from "@/lib/billing/stripe";
import { captureError } from "@/lib/monitoring/capture";
import { rateLimited } from "@/lib/server/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// POST /api/billing/webhook ← Stripe (signed with STRIPE_WEBHOOK_SECRET). Public; the signature is the authentication.
export async function POST(req: Request) {
  const limited = rateLimited(req, "stripe");
  if (limited) return limited;
  const cfg = stripeConfig();
  if (!cfg.webhookSecret) return NextResponse.json({ error: "Stripe webhooks aren't set up" }, { status: 503 });
  const payload = await req.text();
  if (payload.length > 1_000_000) return NextResponse.json({ error: "Too large" }, { status: 413 });
  const v = verifyStripeSignature(payload, req.headers.get("stripe-signature"), cfg.webhookSecret);
  if (!v.ok) {
    console.warn(`[releaseiq] Stripe webhook rejected: ${v.reason}`);
    return NextResponse.json({ error: `Invalid signature (${v.reason})` }, { status: 400 });
  }
  let event: StripeEvent;
  try {
    event = JSON.parse(payload) as StripeEvent;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  try {
    const r = await handleStripeEvent(getDb(), event, { cfg });
    return NextResponse.json({ received: true, ...r });
  } catch (e) {
    // 500 makes Stripe retry later (the event isn't recorded, so the retry is processed in full).
    captureError(e, { source: "server", route: "POST /api/billing/webhook" });
    return NextResponse.json({ error: "Couldn't process the event" }, { status: 500 });
  }
}
