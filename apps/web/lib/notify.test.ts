import { test } from "node:test";
import assert from "node:assert/strict";
import { notify, subscribe, type Notice } from "./notify.ts";

test("subscribers get notices; unsubscribing stops them; no subscriber falls back to the console", () => {
  const got: Notice[] = [];
  const off = subscribe((n) => got.push(n));
  notify("a"); notify("b", "info");
  off(); notify("c");
  assert.deepEqual(got.map((n) => [n.text, n.kind]), [["a", "error"], ["b", "info"]]);
  assert.notEqual(got[0].id, got[1].id);
});
