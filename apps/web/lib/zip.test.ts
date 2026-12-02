import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { zip, unzipEntry } from "./zip.ts";

const hasZip = (() => { try { execFileSync("zip", ["-v"]); return true; } catch { return false; } })();

test("unzipEntry reads our stored zips and deflated ones from zip -r", { skip: !hasZip && "no zip command" }, async () => {
  const stored = zip([{ name: "a.txt", data: new TextEncoder().encode("hello") as Uint8Array<ArrayBuffer> }]);
  assert.equal(await (await unzipEntry(stored, "a.txt"))!.text(), "hello");
  assert.equal(await unzipEntry(stored, "b.txt"), null);
  const dir = mkdtempSync(join(tmpdir(), "zip-test-"));
  writeFileSync(join(dir, "main.pdf"), "%PDF ".repeat(500));
  execFileSync("zip", ["-qr", "out.zip", "main.pdf"], { cwd: dir });
  const deflated = new Blob([readFileSync(join(dir, "out.zip"))]);
  assert.equal(await (await unzipEntry(deflated, "main.pdf"))!.text(), "%PDF ".repeat(500));
});
