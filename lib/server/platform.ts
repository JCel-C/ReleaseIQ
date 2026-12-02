import { isPlatformAdmin } from "../org";
import type { Viewer } from "../team";
import { error, withUser } from "./http";

/** Routes for the people who run the hosted platform (PLATFORM_ADMINS). */
export function withPlatformAdmin<A extends unknown[]>(handler: (user: Viewer, ...args: A) => Promise<Response>) {
  return withUser<A>(async (user, ...args) => (isPlatformAdmin(user.login) ? handler(user, ...args) : error("Not found", 404)));
}
