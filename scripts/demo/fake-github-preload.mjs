// Loaded into the demo app with NODE_OPTIONS="--import <this file>": routes api.github.com calls
// to the fake GitHub (fake-github.mjs) backed by DEMO_GITHUB_STATE. Demo recording only.
import { fileBackedFakeFetch } from "./fake-github.mjs";

const statePath = process.env.DEMO_GITHUB_STATE;
if (statePath) {
  const real = globalThis.fetch;
  globalThis.fetch = fileBackedFakeFetch(statePath, real);
}
