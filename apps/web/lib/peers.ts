// Peer awareness is attacker-controlled (any websocket peer, even read-only): validate before it reaches the DOM.
export const COLORS = ["#2f5bea", "#c2410c", "#0f766e", "#7c3aed", "#be185d", "#4d7c0f"];
export type Peer = { name: string; color: string };
export const colorFor = (name: string) => COLORS[[...name].reduce((a, c) => a + c.charCodeAt(0), 0) % COLORS.length];

/** A safe {name, color} from an awareness `user` value, or null when it is not a plain object. */
export function peerOf(u: unknown): Peer | null {
  if (!u || typeof u !== "object" || Array.isArray(u)) return null;
  const { name, color } = u as Record<string, unknown>;
  const n = (typeof name === "string" ? name : "").replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, "").slice(0, 40);
  return { name: n, color: typeof color === "string" && /^#[0-9a-fA-F]{6}$/.test(color) ? color : colorFor(n) };
}
const safe = (u: unknown) => peerOf(u) ?? { name: "", color: COLORS[0] };

/** yCursorPlugin builders: colour only from the validated value, name via text nodes. */
export function cursorBuilder(u: unknown): HTMLElement {
  const p = safe(u), cursor = document.createElement("span"), label = document.createElement("div");
  cursor.className = "ProseMirror-yjs-cursor"; cursor.style.borderColor = p.color; label.style.backgroundColor = p.color; label.textContent = p.name;
  cursor.append("⁠", label, "⁠");
  return cursor;
}
export const selectionBuilder = (u: unknown) => ({ style: `background-color: ${safe(u).color}70`, class: "ProseMirror-yjs-selection" });
