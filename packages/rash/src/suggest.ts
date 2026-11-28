import { Fragment, Mark, type Node as PMNode } from "prosemirror-model";
import { schema } from "./schema.ts";

// ---------- suggestions (track changes) ----------
// In the editor a suggestion is `suggest_ins`/`suggest_del` marks sharing an id. In the file it is a JSON-LD annotation in the head
// (TextQuoteSelector on the original text) and the body holds the original text only.
export type Suggestion = { id: string; by: string; at: string; agent?: boolean; del: string; ins: string; from: number; to: number };
export type SuggestionOrphan = { id: string; by: string; exact: string; reason: string };
type Piece = { id: string; by: string; at: string; agent?: boolean; kind: "ins" | "del"; text: string; from: number; to: number; block: number };

export const pieces = (doc: PMNode): Piece[] => {
  const out: Piece[] = [];
  doc.descendants((block, bpos) => {
    if (!block.isTextblock) return;
    block.forEach((c, off) => {
      const m = c.marks.find((k) => k.type.name === "suggest_ins" || k.type.name === "suggest_del");
      if (m && c.isText) out.push({ ...m.attrs as { id: string; by: string; at: string; agent?: boolean }, kind: m.type.name === "suggest_ins" ? "ins" : "del", text: c.text!, from: bpos + 1 + off, to: bpos + 1 + off + c.nodeSize, block: bpos });
    });
    return false;
  });
  return out;
};
const stateDoc = (x: PMNode | { doc: PMNode }) => "doc" in x ? x.doc : x;

/** Pending suggestions grouped by id, in document order. `from`/`to` span all pieces of the id. */
export function suggestions(x: PMNode | { doc: PMNode }): Suggestion[] {
  const by = new Map<string, Suggestion>();
  for (const p of pieces(stateDoc(x))) {
    const s = by.get(p.id) ?? { id: p.id, by: p.by, at: p.at, agent: p.agent, del: "", ins: "", from: p.from, to: p.to };
    s[p.kind] += p.text; s.to = Math.max(s.to, p.to);
    by.set(p.id, s);
  }
  return [...by.values()];
}

const MARKUP = new Set(["suggest_ins", "suggest_del", "comment"]);
/** The doc with every suggestion undone (ins text dropped, del marks removed) and comment marks stripped. Same node when there are none. */
export function original(doc: PMNode): PMNode {
  let any = false;
  doc.descendants((n) => { if (n.attrs.comment || n.marks.some((m) => MARKUP.has(m.type.name))) any = true; return !any; });
  if (!any) return doc;
  const walk = (n: PMNode): PMNode | null => {
    if (n.isText) return n.marks.some((m) => m.type.name === "suggest_ins") ? null : n.mark(n.marks.filter((m) => m.type.name !== "suggest_del" && m.type.name !== "comment"));
    const kids: PMNode[] = [];
    n.forEach((c) => { const w = walk(c); if (w) kids.push(w); });
    return n.type.create({ ...n.attrs, ...(n.attrs.comment && { comment: null }) }, Fragment.fromArray(kids), n.marks);
  };
  return walk(doc)!;
}

/** `next` without suggestion/comment marks that `cur` does not carry: marks (and their attribution) an agent forged in its input. */
export function stripForeignMarkup(cur: PMNode, next: PMNode): PMNode {
  const known = new Set<string>();
  const figs = new Set<string>(); // comment ids a figure already carries
  cur.descendants((n) => { for (const m of n.marks) if (MARKUP.has(m.type.name)) known.add(JSON.stringify(m.toJSON())); for (const c of String(n.attrs.comment ?? "").split(" ")) if (c) figs.add(c); });
  const walk = (n: PMNode): PMNode => {
    if (n.isText) return n.mark(n.marks.filter((m) => !MARKUP.has(m.type.name) || known.has(JSON.stringify(m.toJSON()))));
    const kids: PMNode[] = []; n.forEach((c) => kids.push(walk(c)));
    const mine = n.attrs.comment ? String(n.attrs.comment).split(" ").filter((c) => figs.has(c)).join(" ") || null : null; // forged ids on a figure are dropped, like forged marks
    return n.attrs.comment !== undefined && mine !== n.attrs.comment ? n.type.create({ ...n.attrs, comment: mine }, Fragment.fromArray(kids), n.marks) : n.copy(Fragment.fromArray(kids));
  };
  return walk(next);
}

/** The text a suggestion can express: original text of paragraphs and headings in the body; figures, tables, code, math and the header are left out. */
export function suggestibleView(doc: PMNode): string {
  const walk = (n: PMNode): unknown => n.type.name === "paragraph" || n.type.name === "heading" ? n.toJSON()
    : CONTAINERS.has(n.type.name) ? [n.type.name, ...n.children.map(walk)] : "~" + n.type.name;
  return JSON.stringify(original(doc).children.slice(5).map(walk));
}

// Minimal shape of a prosemirror-transform Transform (state.tr or new Transform(doc)); rash does not depend on prosemirror-transform.
type Tr = { doc: PMNode; removeMark(from: number, to: number, mark: any): any; delete(from: number, to: number): any };
const resolve = (tr: Tr, id: string, keep: "ins" | "del") => {
  const ps = pieces(tr.doc).filter((p) => p.id === id);
  if (!ps.length) return null;
  ps.reverse(); // descending: deletes never shift earlier pieces
  ps.forEach((p, i) => {
    if (p.kind === keep) tr.removeMark(p.from, p.to, schema.marks[`suggest_${keep}`]);
    else tr.delete(p.from, p.to);
    if (ps[i + 1]?.block !== p.block) prune(tr, p.block);
  });
  return tr;
};
// A block emptied by accept/reject goes away, with parents that held only it. Never header nodes (not paragraph/heading) nor the last section.
const PRUNE = new Set(["section", "list_item", "bullet_list", "ordered_list", "blockquote"]);
function prune(tr: Tr, pos: number) {
  const n = tr.doc.nodeAt(pos);
  if (!n || n.content.size || !["paragraph", "heading"].includes(n.type.name)) return;
  const $ = tr.doc.resolve(pos);
  let from = pos, to = pos + n.nodeSize;
  for (let d = $.depth; d >= 0; d--) {
    const parent = $.node(d), i = $.index(d);
    if (parent.canReplace(i, i + 1)) { tr.delete(from, to); return; }
    if (parent.childCount !== 1 || !PRUNE.has(parent.type.name)) return;
    from = d ? $.before(d) : from; to = d ? $.after(d) : to;
  }
}
/** Accept: keep the inserted text, delete the deleted text. Mutates and returns `tr` (null when `id` is unknown). */
export const acceptSuggestion = (tr: Tr, id: string) => resolve(tr, id, "ins");
/** Reject: delete the inserted text, keep the deleted text. Mutates and returns `tr` (null when `id` is unknown). */
export const rejectSuggestion = (tr: Tr, id: string) => resolve(tr, id, "del");

// ---------- document difference -> suggestions ----------
const DIRECT = new Error("direct");
const FORMAT = (m: Mark) => m.type.name !== "comment" && m.type.name !== "suggest_ins" && m.type.name !== "suggest_del";
const CONTAINERS = new Set(["section", "list_item", "bullet_list", "ordered_list", "blockquote"]);
/** `n` as if every suggestion were accepted and comments did not exist. */
const accepted = (n: PMNode): PMNode | null => {
  if (n.isText) return n.marks.some((m) => m.type.name === "suggest_del") ? null : n.mark(n.marks.filter(FORMAT));
  const kids: PMNode[] = []; n.forEach((c) => { const w = accepted(c); if (w) kids.push(w); });
  return n.copy(Fragment.fromArray(kids));
};
type Item = { t?: string; n?: PMNode; marks: readonly Mark[] };
const itemsOf = (b: PMNode) => { const o: Item[] = []; b.forEach((c) => { if (c.isText) for (const t of c.text!) o.push({ t, marks: c.marks }); else o.push({ n: c, marks: c.marks }); }); return o; };
const keyOf = (i: Item) => (i.t ?? "￼" + JSON.stringify(i.n!.toJSON())) + "|" + i.marks.filter(FORMAT).map((m) => JSON.stringify(m.toJSON())).sort().join();
const sug = (n: string, i: Item) => i.marks.find((m) => m.type.name === n);

/**
 * Express `after` as suggestions on `before` (suggest_ins / suggest_del, one id per contiguous change). Existing suggestions and comments in `before` stay.
 * `direct: true` means part of the change cannot be expressed as suggestions (figure, table, code or formula blocks inserted) and was applied directly.
 * `whole: true` means none of it could (header changes, or a figure/table/code block removed): `doc` is then `after`, text included, so callers must police it.
 * shortcut: one contiguous change per paragraph (common prefix/suffix), blocks paired by position within a gap; upgrade to a real diff if agents make several separate edits in one paragraph.
 */
export function asSuggestions(before: PMNode, after: PMNode, opts: { by: string; agent?: boolean; at?: string; id?: () => string }): { doc: PMNode; direct: boolean; whole: boolean } {
  const at = opts.at ?? new Date().toISOString(), nextId = opts.id ?? (() => "s-" + crypto.randomUUID().slice(0, 8));
  const mk = (type: "suggest_ins" | "suggest_del", id: string) => schema.marks[type].create({ id, by: opts.by, at, agent: !!opts.agent });
  const key = (n: PMNode) => JSON.stringify(accepted(n)!.toJSON());
  const ghost = (n: PMNode) => !!n.textContent && !accepted(n)!.textContent;
  const textual = (n: PMNode) => n.type.name === "paragraph" || n.type.name === "heading";
  // Whole block inserted (kind "suggest_ins", from `after`) or deleted (from `before`), all under one id. Blocks with no text to mark
  // (figures, tables, code, formulas, empty paragraphs) are inserted directly: `partial` records that; removing one goes DIRECT.
  let partial = false;
  const markAll = (n: PMNode, type: "suggest_ins" | "suggest_del", id: string): PMNode => {
    if (textual(n) && n.content.size) {
      const kids: PMNode[] = [];
      n.forEach((c) => {
        if (type === "suggest_ins") kids.push(c.mark(mk(type, id).addToSet(c.marks.filter(FORMAT))));
        else if (c.marks.some((m) => m.type.name === "suggest_ins")) return; // someone's pending insertion: deleting it just removes it
        else kids.push(c.marks.some((m) => m.type.name === "suggest_del") ? c : c.mark(mk(type, id).addToSet(c.marks)));
      });
      return n.copy(Fragment.fromArray(kids));
    }
    if (!textual(n) && CONTAINERS.has(n.type.name)) {
      const kids: PMNode[] = []; n.forEach((c) => { kids.push(markAll(c, type, id)); });
      return n.copy(Fragment.fromArray(kids));
    }
    if (type === "suggest_del") throw DIRECT; // a removed figure/table/code block can't wait for a decision (its links would dangle), so the whole change goes direct (callers police it)
    partial = true;
    return n;
  };
  const textDiff = (b: PMNode, x: PMNode): PMNode => {
    const bi = itemsOf(b), ai = itemsOf(x), liveIdx = bi.flatMap((i, k) => sug("suggest_del", i) ? [] : [k]);
    const lvOf = new Array<number>(bi.length).fill(-1); liveIdx.forEach((k, v) => (lvOf[k] = v));
    const lk = liveIdx.map((k) => keyOf(bi[k])), ak = ai.map(keyOf);
    let p = 0, s = 0;
    while (p < lk.length && p < ak.length && lk[p] === ak[p]) p++;
    while (s < lk.length - p && s < ak.length - p && lk[lk.length - 1 - s] === ak[ak.length - 1 - s]) s++;
    const end = lk.length - s, ins = ai.slice(p, ak.length - s);
    if (end === p && !ins.length) return b;
    const ipos = end > p ? liveIdx[end - 1] + 1 : end < lk.length ? liveIdx[end] : bi.length;
    const hp = bi[ipos - 1] && sug("suggest_ins", bi[ipos - 1]), hn = bi[ipos] && sug("suggest_ins", bi[ipos]);
    const host = hp && hn && hp.attrs.id === hn.attrs.id ? hp : null; // a change inside someone's insertion stays inside it
    let id = ""; const sid = () => (id ||= nextId());
    const out: PMNode[] = [];
    const push = (i: Item, marks: readonly Mark[]) => {
      const last = out[out.length - 1];
      if (i.n) out.push(i.n.mark(marks as Mark[]));
      else if (last?.isText && Mark.sameSet(last.marks, marks)) out[out.length - 1] = schema.text(last.text! + i.t, marks as Mark[]);
      else out.push(schema.text(i.t!, marks as Mark[]));
    };
    const emit = () => { for (const i of ins) push(i, (host ?? mk("suggest_ins", sid())).addToSet(i.marks.filter(FORMAT))); };
    bi.forEach((i, k) => {
      if (k === ipos) emit();
      const lv = lvOf[k];
      if (lv < p || lv >= end) push(i, i.marks);
      else if (!sug("suggest_ins", i)) push(i, mk("suggest_del", sid()).addToSet(i.marks));
    });
    if (ipos === bi.length) emit();
    return b.copy(Fragment.fromArray(out));
  };
  const seq = (bk: PMNode[], ak: PMNode[]): PMNode[] => {
    const bs = bk.map(key), as = ak.map(key), m = bk.length, n = ak.length;
    const dp = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
    for (let i = m - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--) dp[i][j] = bs[i] === as[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    const out: PMNode[] = [];
    let i = 0, j = 0;
    const gap = (B: PMNode[], A: PMNode[]) => {
      let a = 0;
      for (const b of B) {
        const x = A[a];
        if (ghost(b)) out.push(b); // already deleted
        else if (x && b.type === x.type && JSON.stringify(b.attrs) === JSON.stringify(x.attrs) && (textual(b) || CONTAINERS.has(b.type.name))) {
          out.push(textual(b) ? textDiff(b, x) : b.copy(Fragment.fromArray(seq(kids(b), kids(x))))); a++;
        } else { out.push(markAll(b, "suggest_del", nextId())!); }
      }
      for (const x of A.slice(a)) { out.push(markAll(x, "suggest_ins", nextId())!); }
    };
    const matches: [number, number][] = [];
    while (i < m && j < n) {
      if (bs[i] === as[j]) { matches.push([i, j]); i++; j++; } else if (dp[i + 1][j] >= dp[i][j + 1]) i++; else j++;
    }
    matches.push([m, n]);
    let pi = 0, pj = 0;
    for (const [mi, mj] of matches) { gap(bk.slice(pi, mi), ak.slice(pj, mj)); if (mi < m) out.push(bk[mi]); pi = mi + 1; pj = mj + 1; } // matched blocks are unchanged: keep their marks
    return out;
  };
  const kids = (n: PMNode) => { const o: PMNode[] = []; n.forEach((c) => o.push(c)); return o; };
  try {
    const hk = kids(before).slice(0, 5), hb = kids(after).slice(0, 5);
    if (hk.length !== 5 || hk.some((c, i) => !c.eq(hb[i]))) throw DIRECT;
    const doc = before.copy(Fragment.fromArray([...hk, ...seq(kids(before).slice(5), kids(after).slice(5))]));
    try { doc.check(); } catch { throw DIRECT; }
    return { doc, direct: partial, whole: false };
  } catch (e) { if (e !== DIRECT) throw e; return { doc: after, direct: true, whole: true }; }
}

