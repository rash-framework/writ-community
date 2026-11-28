import { test } from "node:test";
import assert from "node:assert/strict";
import { parseHTML } from "linkedom";
import { peerOf, cursorBuilder, selectionBuilder, COLORS } from "./peers.ts";

test("peerOf rejects non-objects and sanitises fields", () => {
  for (const u of [null, undefined, "x", 5, ["a"]]) assert.equal(peerOf(u), null);
  assert.deepEqual(peerOf({}), { name: "", color: COLORS[0] });
  assert.equal(peerOf({ name: 5 })!.name, "");
  assert.equal(peerOf({ name: "a".repeat(100) })!.name.length, 40);
  assert.equal(peerOf({ name: "a\nb\u0000c" })!.name, "abc");
  assert.equal(peerOf({ name: "x", color: "#AbC123" })!.color, "#AbC123");
  for (const color of ["red; position:fixed", "#fff", "#12345g", 7, "#123456; x:y"]) assert.ok(COLORS.includes(peerOf({ name: "x", color })!.color));
  assert.equal([...peerOf({ name: "Éva" })!.name][0], "É");
});

test("cursor and selection builders never emit injected style", () => {
  const { document } = parseHTML("<!doctype html><html><body></body></html>");
  (globalThis as { document?: unknown }).document = document;
  const bad = { name: "<img src=x onerror=1>", color: "red; position:fixed" };
  const el = cursorBuilder(bad);
  assert.ok(!el.outerHTML.includes("position"), el.outerHTML);
  assert.ok(!el.querySelector("img"));
  assert.ok(el.querySelector("div")!.textContent === bad.name);
  assert.ok(!selectionBuilder(bad).style.includes("position"));
  assert.match(selectionBuilder({ name: "a", color: "#112233" }).style, /#11223370/);
  assert.ok(cursorBuilder("junk"));
  delete (globalThis as { document?: unknown }).document;
});
