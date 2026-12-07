// Next.js calls register() once when the server starts.
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startLiveServices } = await import("./lib/live/scheduler");
    startLiveServices();
  }
}

// Next.js calls this for errors thrown while rendering pages or running route handlers that nothing
// else caught. They are recorded (grouped, scrubbed) and alerted on (lib/monitoring).
export async function onRequestError(err: unknown, request: { path: string; method: string }) {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { captureError } = await import("./lib/monitoring/capture");
  captureError(err, { source: "server", route: request.path });
}
