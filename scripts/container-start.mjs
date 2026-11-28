// Runs the API/collab server and the web app in one container, on WEB_PORT and SERVER_PORT (see .env.template).
// If either stops, stop both, so the container exits and its restart policy brings it back whole.
import { spawn } from "node:child_process";
const SERVER_PORT = process.env.SERVER_PORT ?? "8544", WEB_PORT = process.env.WEB_PORT ?? "8543";
const env = { ...process.env, SERVER_PORT, WEB_PORT, INTERNAL_API_URL: process.env.INTERNAL_API_URL ?? `http://localhost:${SERVER_PORT}` };
const kids = [
  spawn("node", ["apps/server/src/index.ts"], { stdio: "inherit", env }),
  spawn("node", ["apps/web/.next/standalone/writ/apps/web/server.js"], { stdio: "inherit", env: { ...env, PORT: WEB_PORT, HOSTNAME: "0.0.0.0" } }),
];
for (const k of kids) k.on("exit", (code) => { for (const o of kids) o.kill(); process.exit(code ?? 1); });
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => { for (const k of kids) k.kill(sig); });
