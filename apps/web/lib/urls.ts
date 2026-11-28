// Where browsers reach the Writ server, from the root .env (NEXT_PUBLIC_* is baked into the browser bundle at build time).
// Kept out of lib/editor so the home page doesn't pull in ProseMirror.
export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8544";
export const COLLAB_URL = process.env.NEXT_PUBLIC_COLLAB_URL ?? "ws://localhost:8544";
