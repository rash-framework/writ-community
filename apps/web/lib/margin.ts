// Pure layout for the margin cards: each card at its anchor, no overlaps, the active card exactly on its anchor.
export type MarginItem = { id: string; anchorTop: number; height: number };

/** Tops for `items` (document order, same order out). Neighbours of the active card move around it; without room above (top < 0) the active card is pushed down instead. */
export function layout(items: MarginItem[], activeId: string | null, gap = 8): number[] {
  const tops = items.map((i) => i.anchorTop), a = items.findIndex((i) => i.id === activeId);
  const down = (from: number) => { for (let i = Math.max(from, 1); i < items.length; i++) tops[i] = Math.max(tops[i], tops[i - 1] + items[i - 1].height + gap); };
  if (a < 0) { down(1); return tops; }
  down(a + 1);
  for (let i = a - 1; i >= 0; i--) tops[i] = Math.min(tops[i], tops[i + 1] - items[i].height - gap);
  if (tops[0] < 0) { tops[0] = 0; down(1); }
  return tops;
}
