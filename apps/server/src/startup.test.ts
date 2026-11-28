import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

const boot = (env: Record<string, string>) => spawnSync(process.execPath, ["src/index.ts"], { env: { PATH: process.env.PATH!, DB_PATH: ":memory:", SERVER_PORT: "0", ...env }, encoding: "utf8", timeout: 10_000 });

test("the server refuses a short AGENT_TOKENS token, or OPEN_ACCESS in production", () => {
  assert.match(boot({ AGENT_TOKENS: "Claude:change-me" }).stderr, /each token must be at least 32/);
  assert.match(boot({ AGENT_TOKENS: "no-name-token-0123456789abcdef0123456789" }).stderr, /name:token/);
  assert.match(boot({ OPEN_ACCESS: "1", NODE_ENV: "production" }).stderr, /refusing to start in production/);
});
