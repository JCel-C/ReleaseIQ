// Next.js calls register() once when the server starts.
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startLiveServices } = await import("./lib/live/scheduler");
    startLiveServices();
  }
}
