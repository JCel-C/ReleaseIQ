import { publicUrl } from "../live/publicUrl";

/** Server configuration from environment variables (see .env.example). */
export function githubConfig() {
  const clientId = process.env.GITHUB_CLIENT_ID ?? "";
  const clientSecret = process.env.GITHUB_CLIENT_SECRET ?? "";
  const appUrl = publicUrl(); // APP_URL / PUBLIC_URL, or discovered from the Cloudflare tunnel
  return {
    clientId,
    clientSecret,
    appUrl,
    redirectUri: `${appUrl}/api/auth/github/callback`,
    // `repo` is needed to read private repositories. Use "public_repo read:user" for public-only.
    scopes: process.env.GITHUB_SCOPES ?? "repo read:user",
    configured: Boolean(clientId && clientSecret && process.env.SESSION_SECRET),
  };
}

/** Import limits per run. Keeps the first sync fast; later syncs upsert. */
export const importLimits = {
  pulls: Number(process.env.IMPORT_MAX_PULLS ?? 200),
  commits: Number(process.env.IMPORT_MAX_COMMITS ?? 500),
  releases: Number(process.env.IMPORT_MAX_RELEASES ?? 100),
};
