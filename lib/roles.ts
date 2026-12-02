/**
 * Every approval role the engine can request (lib/engine/narrative.ts) and people can hold
 * (lib/team.ts). Kept free of server code so browser components (the methodology builder) can
 * use it. tests/team.test.mts keeps it in sync with the engine.
 */
export const APPROVAL_ROLES = [
  "Engineering lead",
  "Security",
  "Database owner / DBA",
  "Data owner",
  "Finance operations",
  "Platform / SRE",
  "API owner",
  "Change Advisory Board",
] as const;
