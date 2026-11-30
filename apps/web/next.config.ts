import type { NextConfig } from "next";
import { fileURLToPath } from "node:url";

const config: NextConfig = {
  experimental: { agentUpgrade: "security" },
  transpilePackages: ["@writeditor/rash", "@rash-framework/styles"],
  allowedDevOrigins: ["192.168.1.*"], // let LAN PCs load dev assets/HMR; Next blocks other origins by default
  headers: async () => [{ source: "/:path*", headers: [{ key: "X-Frame-Options", value: "DENY" },
    // Second layer behind the sanitizer; script-src (with a nonce) is set per request in proxy.ts.
    { key: "Content-Security-Policy", value: "object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'" },
    { key: "X-Content-Type-Options", value: "nosniff" }, { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" }] }],
  output: "standalone", // slim server bundle for the container image
  outputFileTracingRoot: fileURLToPath(new URL("../..", import.meta.url)), // the monorepo root, so the workspace packages are traced too
  turbopack: { root: fileURLToPath(new URL("../..", import.meta.url)) },
};

export default config;
