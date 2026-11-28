import { Fragment, Mark, type Node as PMNode } from "prosemirror-model";
import { schema } from "./schema.ts";
import { pieces, type SuggestionOrphan } from "./suggest.ts";

/** A name safe to show and export: an email becomes its local part (never the address). */
export const displayName = (n: string) => /^[^\s@]+@[^\s@]+$/.test(n.trim()) ? n.trim().split("@")[0] : n;
const QUOTE = 32, LEAF = "\ufffc";
const flat = (n: PMNode, skipIns = false) => { let t = ""; n.forEach((c) => { if (!(skipIns && c.marks.some((m) => m.type.name === "suggest_ins"))) t += c.isText ? c.text : LEAF; }); return t; };

const sourceOf = (doc: PMNode, block: number) => { const $p = doc.resolve(block); for (let d = $p.depth; d >= 0; d--) if ($p.node(d).attrs.id) return "#" + $p.node(d).attrs.id; return "#"; };
const CTX = ["http://www.w3.org/ns/anno.jsonld", { writ: "urn:writ:" }];

// ---------- comments ----------
export type Annotation = { id: string; motivation: "commenting" | "replying"; creator: { type: string; name: string; id?: string }; created: string;
  body: { type: "TextualBody"; value: string }; target: { id?: string; source?: string; selector?: { type: "TextQuoteSelector"; exact: string; prefix?: string; suffix?: string } }; "writ:status"?: "open" | "resolved" };
type CPart = { block: number; o: number; text: string };
const commentParts = (doc: PMNode) => {
  const by = new Map<string, { id: string; from: number; to: number; parts: CPart[] }>();
  doc.descendants((blk, bpos) => {
    if (!blk.isTextblock) return;
    let o = 0;
    blk.forEach((c, off) => {
      const ins = c.marks.some((m) => m.type.name === "suggest_ins"), t = ins ? "" : c.isText ? c.text! : LEAF;
      for (const m of c.marks) if (m.type.name === "comment") {
        const from = bpos + 1 + off, e = by.get(m.attrs.id) ?? { id: m.attrs.id as string, from, to: from, parts: [] };
        e.to = from + c.nodeSize;
        const last = e.parts[e.parts.length - 1];
        if (last?.block === bpos) last.text += t; else e.parts.push({ block: bpos, o, text: t });
        by.set(e.id, e);
      }
      o += ins ? 0 : c.isText ? c.text!.length : 1;
    });
    return false;
  });
  return [...by.values()];
};
/** Comment anchors in document order. `quote` is the original text under the mark (pending insertions excluded); blocks joined by "\n". */
export const comments = (doc: PMNode): { id: string; from: number; to: number; quote: string }[] =>
  commentParts(doc).map((c) => ({ id: c.id, from: c.from, to: c.to, quote: c.parts.map((p) => p.text).join("\n") }));
const asAnn = (v: unknown): Annotation | null => v && typeof v === "object" && typeof (v as Annotation).id === "string" ? v as Annotation : null;
const byCreated = (a: Annotation, b: Annotation) => String(a.created).localeCompare(String(b.created));
/** Comment threads: each root comment with its replies, oldest first. */
export function threads(annotations: Record<string, unknown>): { root: Annotation; replies: Annotation[] }[] {
  const all = Object.values(annotations).map(asAnn).filter((a): a is Annotation => !!a);
  return all.filter((a) => a.motivation === "commenting").sort(byCreated).map((root) => ({ root, replies: all.filter((a) => a.motivation === "replying" && a.target?.id === root.id).sort(byCreated) }));
}
/** Replies to a comment or suggestion id (the discussion on a suggestion), oldest first. */
export const discussion = (annotations: Record<string, unknown>, id: string): Annotation[] =>
  Object.values(annotations).map(asAnn).filter((a): a is Annotation => !!a && a.motivation === "replying" && a.target?.id === id).sort(byCreated);

export function annotationsScript(doc: PMNode, annotations: Record<string, unknown> = {}): string {
  const ps = pieces(doc);
  const graph: unknown[] = [...new Set(ps.map((p) => p.id))].map((id) => {
    const mine = ps.filter((p) => p.id === id), block = mine[0].block, inBlock = mine.filter((p) => p.block === block); // shortcut: a suggestion spanning blocks keeps only its first block; upgrade if cross-block suggestions are allowed
    const node = doc.nodeAt(block)!, text = flat(node, true);
    let o = 0; node.forEach((c, off) => { if (block + 1 + off < inBlock[0].from && !c.marks.some((m) => m.type.name === "suggest_ins")) o += c.isText ? c.text!.length : 1; });
    const exact = inBlock.filter((p) => p.kind === "del").map((p) => p.text).join("");
    return { "@context": CTX, id: `#sg-${id}`, type: "Annotation", motivation: "editing",
      creator: { type: mine[0].agent ? "Software" : "Person", name: displayName(mine[0].by) }, ...(mine[0].at ? { created: mine[0].at } : {}),
      body: { type: "TextualBody", value: inBlock.filter((p) => p.kind === "ins").map((p) => p.text).join("") },
      target: { source: sourceOf(doc, block), selector: { type: "TextQuoteSelector", exact, prefix: text.slice(Math.max(0, o - QUOTE), o), suffix: text.slice(o + exact.length, o + exact.length + QUOTE) } } };
  });
  const known = new Set(ps.map((p) => p.id));
  for (const c of commentParts(doc)) {
    const ann = asAnn(annotations[c.id]), part = c.parts.find((p) => p.text);
    if (!ann || ann.motivation !== "commenting" || !part) continue;
    known.add(c.id);
    const text = flat(doc.nodeAt(part.block)!, true);
    graph.push({ "@context": CTX, type: "Annotation", ...ann, creator: { ...ann.creator, name: displayName(String(ann.creator?.name ?? "")) }, target: { source: sourceOf(doc, part.block),
      selector: { type: "TextQuoteSelector", exact: part.text, prefix: text.slice(Math.max(0, part.o - QUOTE), part.o), suffix: text.slice(part.o + part.text.length, part.o + part.text.length + QUOTE) } } });
  }
  doc.descendants((n) => { // comments on a whole figure: no text to quote, so the annotation points at the figure's id
    for (const cid of String(n.attrs.comment ?? "").split(" ")) {
      const ann = cid && n.attrs.id ? asAnn(annotations[cid]) : null;
      if (!ann || ann.motivation !== "commenting") continue;
      known.add(cid);
      graph.push({ "@context": CTX, type: "Annotation", ...ann, creator: { ...ann.creator, name: displayName(String(ann.creator?.name ?? "")) }, target: { source: `#${n.attrs.id}` } });
    }
  });
  for (const v of Object.values(annotations)) { const r = asAnn(v); if (r?.motivation === "replying" && known.has(String(r.target?.id))) graph.push({ "@context": CTX, type: "Annotation", ...r, creator: { ...r.creator, name: displayName(String(r.creator?.name ?? "")) } }); }
  if (!graph.length) return "";
  // "<" escaped so hostile text cannot close the script element.
  return `  <script type="application/ld+json" id="annotations">${JSON.stringify({ "@graph": graph }).replace(/</g, "\\u003c")}</script>\n`;
}

/** Put comment `cid` on the figure with this id (comments on images and listings, which have no text to mark). Stored as an annotation that points at the figure (see annotationsScript). */
function withFigureComment(doc: PMNode, figId: string, cid: string): PMNode {
  const rec = (n: PMNode): PMNode => {
    if (n.isText) return n;
    const kids: PMNode[] = []; n.forEach((c) => kids.push(rec(c)));
    return n.type.create(n.type.name === "figure" && n.attrs.id === figId ? { ...n.attrs, comment: [n.attrs.comment, cid].filter(Boolean).join(" ") } : n.attrs, Fragment.fromArray(kids), n.marks);
  };
  return rec(doc);
}

export function applyAnnotations(doc: PMNode, json: string): { doc: PMNode; orphans: SuggestionOrphan[]; annotations: Record<string, Annotation> } {
  const orphans: SuggestionOrphan[] = [], annotations: Record<string, Annotation> = {};
  let graph: any[] = [];
  try { const g = JSON.parse(json)?.["@graph"]; if (Array.isArray(g)) graph = g; } catch {}
  type Edit = { o: number; id: string; by: string; at: string; agent: boolean; exact: string; ins: string };
  const edits = new Map<number, Edit[]>(); // textblock pos -> edits
  const blocks: [number, PMNode][] = []; // textblocks with their text, per source
  doc.descendants((n, pos) => { if (n.isTextblock) { blocks.push([pos, n]); return false; } });
  for (const a of graph) {
    const q = a?.target?.selector, str = (v: unknown) => typeof v === "string" ? v : "";
    const isC = a?.motivation === "commenting", by0 = str(a?.creator?.name);
    if (a?.motivation === "replying" && str(a?.id)) { const { "@context": _, ...r } = a; annotations[r.id] = r; continue; }
    if (isC && str(a?.id)) { const { "@context": _, ...r } = a; annotations[r.id] = r; }
    if (isC && str(a?.id) && !str(q?.exact) && str(a?.target?.source)) { // a comment on a whole figure (image, listing): it points at the figure's id and has no quote
      doc = withFigureComment(doc, str(a.target.source).replace(/^#/, ""), str(a.id));
      continue;
    }
    const id = isC ? str(a?.id) : str(a?.id).replace(/^#sg-/, ""), by = by0, exact = str(q?.exact), prefix = str(q?.prefix), suffix = str(q?.suffix), ins = str(a?.body?.value);
    const orphan = (reason: string) => orphans.push({ id, by, exact, reason });
    if (!id || (!isC && a?.motivation !== "editing") || q?.type !== "TextQuoteSelector" || (!exact && !ins)) { orphan("invalid annotation"); continue; }
    const src = str(a?.target?.source).replace(/^#/, "");
    let scope: PMNode | null = src ? null : doc;
    if (src) doc.descendants((n) => { if (!scope && n.attrs.id === src) scope = n; return !scope; });
    if (!scope) { orphan(`section #${src} not found`); continue; }
    const hits: [number, number][] = [];
    for (const [pos, b] of blocks) {
      if (scope !== doc && b !== scope && !inside(doc, scope, pos)) continue;
      const t = flat(b);
      for (let i = 0; i + exact.length <= t.length; i++) // also covers exact "" (pure insertion)
        if (t.startsWith(exact, i) && t.slice(0, i).endsWith(prefix) && t.startsWith(suffix, i + exact.length)) hits.push([pos, i]);
    }
    if (hits.length !== 1) { orphan(hits.length ? "ambiguous quote" : "quote not found"); continue; }
    if (isC) { doc = withMark(doc, hits[0][0], hits[0][1], hits[0][1] + exact.length, schema.marks.comment.create({ id })); continue; }
    const at = str(a?.created), agent = a?.creator?.type === "Software";
    edits.set(hits[0][0], [...(edits.get(hits[0][0]) ?? []), { o: hits[0][1], id, by, at, agent, exact, ins }]);
  }
  if (!edits.size) return { doc, orphans, annotations };
  const mk = (type: string, e: Edit) => schema.marks[type].create({ id: e.id, by: e.by, at: e.at, agent: e.agent });
  const rebuild = (n: PMNode, pos: number): PMNode => {
    const es = edits.get(pos);
    if (es) {
      let out = Fragment.empty, cur = 0;
      for (const e of es.sort((x, y) => x.o - y.o)) {
        if (e.o < cur) { orphans.push({ id: e.id, by: e.by, exact: e.exact, reason: "overlaps another suggestion" }); continue; }
        out = out.append(n.content.cut(cur, e.o));
        const end = e.o + e.exact.length;
        if (e.exact) n.content.cut(e.o, end).forEach((c) => { out = out.addToEnd(c.mark(mk("suggest_del", e).addToSet(c.marks))); });
        if (e.ins) out = out.append(Fragment.from(schema.text(e.ins, [mk("suggest_ins", e)])));
        cur = end;
      }
      return n.copy(out.append(n.content.cut(cur)));
    }
    if (n.isTextblock || n.isLeaf) return n;
    const kids: PMNode[] = []; n.forEach((c, off) => kids.push(rebuild(c, pos + 1 + off)));
    return n.copy(Fragment.fromArray(kids));
  };
  return { doc: rebuild(doc, -1), orphans, annotations };
}
const inside = (doc: PMNode, scope: PMNode, pos: number) => { const $p = doc.resolve(pos); for (let d = $p.depth; d >= 0; d--) if ($p.node(d) === scope) return true; return false; };

/** `doc` with `mark` added over [a, b) of the textblock at `blockPos` (offsets within its content). */
function withMark(doc: PMNode, blockPos: number, a: number, b: number, m: Mark): PMNode {
  const rec = (n: PMNode, pos: number): PMNode => {
    if (pos === blockPos) {
      let out = Fragment.empty, off = 0;
      n.forEach((c) => {
        const s = off, e = (off += c.nodeSize), x = Math.max(a, s), y = Math.min(b, e);
        if (x >= y) { out = out.addToEnd(c); return; }
        if (x > s) out = out.addToEnd(c.cut(0, x - s));
        out = out.addToEnd(c.cut(x - s, y - s).mark(m.addToSet(c.marks)));
        if (y < e) out = out.addToEnd(c.cut(y - s));
      });
      return n.copy(out);
    }
    if (n.isTextblock || n.isLeaf) return n;
    const kids: PMNode[] = []; n.forEach((c, off) => kids.push(rec(c, pos + 1 + off)));
    return n.copy(Fragment.fromArray(kids));
  };
  return rec(doc, -1);
}
