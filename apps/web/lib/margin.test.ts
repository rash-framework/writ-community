import { test } from "node:test";
import assert from "node:assert/strict";
import { layout, type MarginItem } from "./margin.ts";
import { blockedByCompare, COMPARE_MSG } from "./compare.ts";

const it = (id: string, anchorTop: number, height = 50): MarginItem => ({ id, anchorTop, height });
const ok = (items: MarginItem[], tops: number[], gap = 8) => items.forEach((x, i) => i && assert.ok(tops[i] >= tops[i - 1] + items[i - 1].height + gap, `overlap at ${i}`));

test("empty, single and zero-height", () => {
  assert.deepEqual(layout([], null), []);
  assert.deepEqual(layout([it("a", 120)], "a"), [120]);
  assert.deepEqual(layout([it("a", 10, 0), it("b", 10, 0)], null), [10, 18]);
});
test("far apart cards stay at their anchors", () => assert.deepEqual(layout([it("a", 0), it("b", 200), it("c", 400)], null), [0, 200, 400]));
test("overlaps are pushed down, order kept, gap respected", () => {
  const items = [it("a", 100), it("b", 110), it("c", 120)], t = layout(items, null);
  assert.deepEqual(t, [100, 158, 216]); ok(items, t);
});
test("the active card sits on its anchor; earlier ones move up, later ones down", () => {
  const items = [it("a", 100), it("b", 110), it("c", 120)], t = layout(items, "b");
  assert.equal(t[1], 110); assert.deepEqual(t, [52, 110, 168]); ok(items, t);
});
test("no room above: the active card is pushed down rather than going negative", () => {
  const items = [it("a", 0), it("b", 10)], t = layout(items, "b");
  assert.deepEqual(t, [0, 58]); ok(items, t);
});
test("many anchors at the same y stack without overlap", () => {
  const items = Array.from({ length: 30 }, (_, i) => it(`c${i}`, 300)), t = layout(items, "c12");
  ok(items, t); assert.ok(t.every((x) => x >= 0)); assert.equal(layout(items, "c0")[0], 300); assert.equal(layout(items, "c3")[3], 300); // room above for 3 cards, not for 12
  ok(items, layout(items, null));
});
test("the compare guard notifies once and reports blocked", () => {
  const said: string[] = [];
  assert.equal(blockedByCompare(true, (m) => said.push(m)), true);
  assert.equal(blockedByCompare(false, (m) => said.push(m)), false);
  assert.deepEqual(said, [COMPARE_MSG]);
});
