import { test } from "node:test";
import assert from "node:assert/strict";
import { popPlace, menuPlace, pillVisible, suggestable, menuGroups, type PillState } from "./ui-placement.ts";

const vp = { w: 1000, h: 800 }, s = { w: 200, h: 34 };
test("pill sits above the selection, flips below at the top, clamps sideways", () => {
  assert.deepEqual(popPlace({ left: 400, right: 500, top: 300, bottom: 320 }, s, vp), { x: 350, y: 258, above: true });
  const f = popPlace({ left: 400, right: 500, top: 10, bottom: 30 }, s, vp); assert.equal(f.above, false); assert.equal(f.y, 38);
  assert.equal(popPlace({ left: 0, right: 20, top: 300, bottom: 320 }, s, vp).x, 8);
  assert.equal(popPlace({ left: 980, right: 1000, top: 300, bottom: 320 }, s, vp).x, 792);
});
test("a popover that prefers below goes above only when below has no room", () => {
  assert.equal(popPlace({ left: 0, right: 10, top: 300, bottom: 320 }, s, vp, "below").above, false);
  assert.equal(popPlace({ left: 0, right: 10, top: 770, bottom: 790 }, s, vp, "below").above, true);
});
test("menu flips and clamps inside the viewport", () => {
  assert.deepEqual(menuPlace(100, 100, { w: 200, h: 300 }, vp), { x: 100, y: 100 });
  assert.deepEqual(menuPlace(900, 700, { w: 200, h: 300 }, vp), { x: 700, y: 400 });
  assert.deepEqual(menuPlace(10, 10, { w: 2000, h: 2000 }, vp), { x: 8, y: 8 });
});
const ok: PillState = { comment: true, collapsed: false, mouseDown: false, menuOpen: false, dismissed: false, focused: true };
test("pill visibility", () => {
  assert.equal(pillVisible(ok), true);
  for (const k of ["collapsed", "mouseDown", "menuOpen", "dismissed"] as const) assert.equal(pillVisible({ ...ok, [k]: true }), false, k);
  for (const k of ["comment", "focused"] as const) assert.equal(pillVisible({ ...ok, [k]: false }), false, k);
});
test("body text only", () => {
  const p = { inlineContent: true, code: false };
  assert.ok(suggestable("section", p, false));
  assert.ok(!suggestable("title", p, false) && !suggestable("section", { inlineContent: true, code: true }, false) && !suggestable("section", p, true));
});
test("menu items by target and role", () => {
  const ed = { edit: true, comment: true }, cm = { edit: false, comment: true };
  assert.deepEqual(menuGroups("text", ed), [["comment", "suggestEdit", "suggestDelete"], ["bold", "italic", "link"], ["cut", "copy", "paste"]]);
  assert.deepEqual(menuGroups("text", cm), [["comment", "suggestEdit", "suggestDelete"], ["copy"]]);
  assert.deepEqual(menuGroups("suggestion", ed)[0], ["accept", "reject", "reply"]);
  assert.deepEqual(menuGroups("suggestion", cm)[0], ["reply"]);
  assert.deepEqual(menuGroups("comment", ed)[0], ["reply", "resolve"]);
  assert.deepEqual(menuGroups("comment", cm)[0], ["reply"]);
  assert.deepEqual(menuGroups("text", ed, false, false), [["comment"], ["cut", "copy", "paste"]], "a figure or a gap: no formatting");
  assert.deepEqual(menuGroups("text", ed, false), [["comment"], ["bold", "italic", "link"], ["cut", "copy", "paste"]], "a comment can go anywhere; a suggestion only in body text");
});
