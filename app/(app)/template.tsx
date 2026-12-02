import type { ReactNode } from "react";

/** Re-mounted on every navigation, so each page eases in (globals.css .riq-page). */
export default function Template({ children }: { children: ReactNode }) {
  return <div className="riq-page">{children}</div>;
}
