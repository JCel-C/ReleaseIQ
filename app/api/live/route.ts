import { getDb } from "@/lib/db";
import { recentEvents, subscribe, type LiveEvent } from "@/lib/live/bus";
import { currentViewer } from "@/lib/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/live: Server-Sent Events stream of the signed-in user's live events.
// Browsers reconnect automatically and resume from Last-Event-ID.
export async function GET(req: Request) {
  const user = await currentViewer();
  if (!user) return new Response("Not signed in", { status: 401 });
  const userId = user.id;
  void getDb();
  const since = Number(req.headers.get("last-event-id") ?? new URL(req.url).searchParams.get("since") ?? 0) || 0;
  const enc = new TextEncoder();
  let cleanup = () => {};

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (e: LiveEvent) => {
        if (e.userId !== userId) return;
        try {
          controller.enqueue(enc.encode(`id: ${e.id}\nevent: live\ndata: ${JSON.stringify(e)}\n\n`));
        } catch {
          cleanup();
        }
      };
      controller.enqueue(enc.encode(`retry: 3000\n: connected\n\n`));
      if (since) recentEvents(since).forEach(send);
      const unsubscribe = subscribe(send);
      const ping = setInterval(() => {
        try {
          controller.enqueue(enc.encode(`: ping ${Date.now()}\n\n`)); // keeps tunnels and proxies from closing the stream
        } catch {
          cleanup();
        }
      }, 20_000);
      cleanup = () => {
        clearInterval(ping);
        unsubscribe();
      };
      req.signal.addEventListener("abort", () => {
        cleanup();
        try {
          controller.close();
        } catch {}
      });
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" },
  });
}
