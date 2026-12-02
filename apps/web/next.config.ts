import type { NextConfig } from "next";
import { fileURLToPath } from "node:url";

const VIEWER_CSP = "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://cdnjs.cloudflare.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'";

const config: NextConfig = {
  experimental: { agentUpgrade: "security" },
  transpilePackages: ["@writeditor/rash", "@rash-framework/styles"],
  allowedDevOrigins: ["192.168.1.*"], // let LAN PCs load dev assets/HMR; Next blocks other origins by default
  headers: async () => [{ source: "/:path*", headers: [{ key: "X-Frame-Options", value: "DENY" },
    // Second layer behind the sanitizer; script-src (with a nonce) is set per request in proxy.ts.
    { key: "Content-Security-Policy", value: "object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'" },
    { key: "X-Content-Type-Options", value: "nosniff" }, { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" }] },
    // RASH's viewer (public/rash): the Export dialog frames its preview page, whose scripts carry no nonce; MathJax comes from cdnjs.
    // rash.js (2018) needs eval and inline handlers, so the page is always a sandbox (an opaque origin, even opened on its own):
    // it cannot read Writ's cookies or storage. Listed after the rule above, so these values replace its.
    { source: "/rash/:path*", headers: [{ key: "X-Frame-Options", value: "SAMEORIGIN" }, { key: "Content-Security-Policy", value: VIEWER_CSP }] },
    { source: "/rash/preview.html", headers: [{ key: "Content-Security-Policy", value: `sandbox allow-scripts; ${VIEWER_CSP}` }] }],
  output: "standalone", // slim server bundle for the container image
  outputFileTracingRoot: fileURLToPath(new URL("../..", import.meta.url)), // the monorepo root, so the workspace packages are traced too
  turbopack: { root: fileURLToPath(new URL("../..", import.meta.url)) },
};

export default config;
