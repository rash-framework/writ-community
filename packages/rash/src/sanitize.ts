import { Fragment, type Node as PMNode } from "prosemirror-model";
import { safeHref, safeSrc } from "./schema.ts";
import { cleanItems } from "./head.ts";

// ---------- sanitizing ----------
// The schema is the allow-list (anything it cannot map is dropped on parse); this closes what a schema cannot say: URLs and the head JSON.
// Every entry path ends here: parseRASH/parseFragment (HTML pane, import, agent writes), and the server runs it over documents that arrive as Yjs updates or were stored before it existed.
const cleanMeta = (s: unknown) => { try { const c = cleanItems(JSON.parse(String(s) || "[]")); return c.length ? JSON.stringify(c) : ""; } catch { return ""; } };
const sanitizeNode = (n: PMNode): PMNode => {
  if (n.isText) { const ms = n.marks.filter((m) => m.type.name !== "link" || safeHref(m.attrs.href)); return ms.length === n.marks.length ? n : n.mark(ms); }
  let attrs = n.attrs;
  if (n.type.name === "image" && !safeSrc(n.attrs.src)) attrs = { ...attrs, src: "" };
  if (n.type.name === "headmeta" && cleanMeta(n.attrs.items) !== n.attrs.items) attrs = { ...attrs, items: cleanMeta(n.attrs.items) };
  const kids = sanitizeFragment(n.content);
  return kids === n.content && attrs === n.attrs ? n : n.type.create(attrs, kids, n.marks);
};
export function sanitizeFragment(f: Fragment): Fragment {
  const out: PMNode[] = []; let changed = false;
  f.forEach((c) => { const w = sanitizeNode(c); if (w !== c) changed = true; out.push(w); });
  return changed ? Fragment.fromArray(out) : f;
}
/** `doc` with unsafe link URLs (anything but http(s), mailto, #) and image sources (anything but a relative path or a data:image/png|jpeg|gif|webp) removed, and the head JSON re-filtered. The same node when nothing needed changing. */
export const sanitizeDoc = (doc: PMNode): PMNode => sanitizeNode(doc);
