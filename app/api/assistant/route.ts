import { getDb } from "@/lib/db";
import { claudeTurn } from "@/lib/assistant/client";
import { handleAsk, type AskBody } from "@/lib/assistant/handler";
import { error, withUser } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// POST /api/assistant { question, history?, page? } → Server-Sent Events (status, text, done | error)
export const POST = withUser(async (user, req: Request) => {
  const body = (await req.json().catch(() => null)) as AskBody | null;
  if (!body) return error("Send JSON: { question }", 400);
  return handleAsk({ db: getDb(), user, body, turn: claudeTurn, signal: req.signal });
});
