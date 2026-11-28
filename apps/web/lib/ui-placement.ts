// Pure rules behind the selection pill, the right-click menu and the suggestion popover (placement and which items show).
export type Rect = { left: number; right: number; top: number; bottom: number };
type Size = { w: number; h: number };
export const GAP = 8;
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(n, Math.max(lo, hi)));

/** Centered on the anchor, above it (flips below when there is no room), kept inside the viewport. */
export function popPlace(a: Rect, s: Size, vp: Size, prefer: "above" | "below" = "above") {
  const room = { above: a.top - s.h - GAP >= 0, below: a.bottom + s.h + GAP <= vp.h };
  const above = prefer === "above" ? room.above || !room.below : !room.below && room.above;
  return { x: clamp((a.left + a.right) / 2 - s.w / 2, GAP, vp.w - s.w - GAP), y: clamp(above ? a.top - s.h - GAP : a.bottom + GAP, GAP, vp.h - s.h - GAP), above };
}
/** A menu opens at the pointer; it flips to the other side of it when it would run off the viewport. */
export function menuPlace(x: number, y: number, s: Size, vp: Size) {
  return { x: clamp(x + s.w > vp.w - GAP ? x - s.w : x, GAP, vp.w - s.w - GAP), y: clamp(y + s.h > vp.h - GAP ? y - s.h : y, GAP, vp.h - s.h - GAP) };
}

/** Only body text can be replaced by a suggestion; the header, code and math cannot. (Comments can go anywhere: see addComment.) */
export const suggestable = (top: string, parent: { inlineContent: boolean; code: boolean }, math: boolean) => top === "section" && parent.inlineContent && !parent.code && !math;

export type PillState = { comment: boolean; collapsed: boolean; mouseDown: boolean; menuOpen: boolean; dismissed: boolean; focused: boolean };
export const pillVisible = (s: PillState) => s.comment && !s.collapsed && !s.mouseDown && !s.menuOpen && !s.dismissed && s.focused;

export type Target = "text" | "suggestion" | "comment";
export type Item = "accept" | "reject" | "reply" | "resolve" | "comment" | "suggestEdit" | "suggestDelete" | "bold" | "italic" | "link" | "cut" | "copy" | "paste";
/** Menu items by what was clicked and the role, in groups (a rule between groups). */
export function menuGroups(target: Target, cap: { edit: boolean; comment: boolean }, rich = true, inline = true): Item[][] {
  const g: Item[][] = [];
  if (target === "suggestion") g.push([...(cap.edit ? ["accept", "reject"] as Item[] : []), ...(cap.comment ? ["reply"] as Item[] : [])]);
  if (target === "comment") g.push([...(cap.comment ? ["reply"] as Item[] : []), ...(cap.edit ? ["resolve"] as Item[] : [])]);
  if (cap.comment) g.push(rich ? ["comment", "suggestEdit", "suggestDelete"] : ["comment"]);
  if (cap.edit && inline) g.push(["bold", "italic", "link"]);
  g.push(cap.edit ? ["cut", "copy", "paste"] : ["copy"]);
  return g.filter((x) => x.length);
}
