/**
 * The product's name in one place. Pure constants, safe in the browser and in the pure renderers.
 *
 * Only names people see live here. Internal identifiers keep the old `releaseiq` / `riq` spelling on
 * purpose (database file, cookies, CSS classes, upload-token prefix, backup format, the PR comment marker,
 * Docker image and Azure resources): renaming them would sign people out or break deployments.
 */
export const BRAND = {
  /** The product, e.g. page titles, emails, documents. */
  name: "Release Steward",
  /** Short form for tight spaces (the wordmark's two halves are `wordmark`). */
  wordmark: ["Release", "Steward"] as const,
  /** The assistant and the reviewer that comments on pull requests. */
  bot: "Steward",
  tagline: "Know the risk before you release",
  /** The hosted service's domain; contact addresses default to it (lib/contact.ts). */
  domain: "releasesteward.com",
  /** Prefix for files people download (evidence packs, exports, recovery codes). */
  filePrefix: "releasesteward",
  /** Repository config file; `.releaseiq.yml` is still read when this one isn't there. */
  configFile: ".releasesteward.yml",
  legacyConfigFile: ".releaseiq.yml",
} as const;
