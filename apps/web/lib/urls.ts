// Where browsers reach the Writ server: PUBLIC_API_URL and PUBLIC_COLLAB_URL from the root .env, read when the web app starts, so one build serves any host.
// The web app's server reads its env; layout.tsx writes the values on <html>, where the browser reads them before any script runs.
// NEXT_PUBLIC_API_URL and NEXT_PUBLIC_COLLAB_URL, the old names, still count when set at build time. Kept out of lib/editor so the home page doesn't pull in ProseMirror.
const page = typeof document === "undefined" ? undefined : document.documentElement.dataset;
export const API_URL = (page ? page.writApi : process.env.PUBLIC_API_URL ?? process.env.NEXT_PUBLIC_API_URL) || "http://localhost:8544";
export const COLLAB_URL = (page ? page.writCollab : process.env.PUBLIC_COLLAB_URL ?? process.env.NEXT_PUBLIC_COLLAB_URL) || "ws://localhost:8544";
