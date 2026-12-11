/**
 * Where this copy of Release Steward runs, so the platform console can say how to change a setting there.
 * deploy/azure/compose.yml sets RELEASEIQ_HOSTING=azure; anything else is the desktop deployment (deploy/start.ps1).
 * Pure: pass the environment in. Browser-safe (no Node imports).
 */
export type Hosting = "azure" | "desktop";

export const hostingOf = (env: Record<string, string | undefined> = process.env): Hosting => (env.RELEASEIQ_HOSTING?.trim().toLowerCase() === "azure" ? "azure" : "desktop");

/** "Add X to Key Vault …, then redeploy." or "Set X in .env.local, then restart." */
export function howToSet(names: string, hosting: Hosting): string {
  return hosting === "azure"
    ? `Add ${names} to Key Vault (deploy\\azure\\set-secrets.ps1 -Set "NAME=value"), then redeploy (Actions → Deploy)`
    : `Set ${names} in .env.local, then restart`;
}

/** What the server is called in hints: "the server" on Azure, "this PC" on the desktop. */
export const machineName = (hosting: Hosting) => (hosting === "azure" ? "the server" : "this PC");
