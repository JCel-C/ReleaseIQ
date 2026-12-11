import { getDb } from "../db";
import { captureError } from "../monitoring/capture";
import { syncSeats } from "./index";

/** After people are added or removed: bring the Stripe subscription's quantity up to date, in the background. */
export function seatsChanged(ownerId: number, actor: string): void {
  void syncSeats(getDb(), ownerId, actor)
    .then((r) => { if (r.outcome.startsWith("failed")) captureError(new Error(`Couldn't update the subscription's people: ${r.outcome}`), { source: "server", route: "/api/team" }); })
    .catch((e) => captureError(e, { source: "server", route: "/api/team" }));
}
