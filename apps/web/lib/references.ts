// The paper's bibliography: list, add, edit, delete, and how citations to it read in the text. Commands only; the panel is components/References.tsx.
import { TextSelection, PluginKey, type Command, type Transaction } from "prosemirror-state";
import { Fragment, Slice, type Node as PMNode } from "prosemirror-model";
import { cslText } from "./bibtex.ts";
import { schema as S, cslOf, outline, type Csl, type OutlineItem } from "@writeditor/rash";

/** What the paper's bibliography guard remembers: entries held after a cut, and entries it pruned (kept for the References panel, so they can be cited again). */
export type Bib = { held: Set<string>; kept: Map<string, { text: string; csl: Csl | null }> };
export const bibKey = new PluginKey<Bib>("bib");
/** Drop a pruned entry from the panel for good. */
export const forgetRef = (id: string): Command => (state, dispatch) => { dispatch?.(state.tr.setMeta(bibKey, { forget: id })); return true; };

/** Bibliography entries in order, numbered like the rendered references. */
export const references = (doc: PMNode) => {
  const out: { id: string; n: number; text: string; key?: string; csl: Csl | null; pos: number }[] = [];
  doc.descendants((n, pos) => { if (n.type === S.nodes.list_item && n.attrs.role === "doc-biblioentry" && n.attrs.id) { const csl = cslOf(n); out.push({ id: n.attrs.id, n: out.length + 1, text: n.textContent, key: csl?.["citation-key"], csl, pos }); } });
  return out;
};

/** Take every uncited entry out of the bibliography; the bibGuard keeps them for the References panel (the paper's library). */
export const pruneUncited: Command = (state, dispatch) => {
  const cited = citeCounts(state.doc), gone = references(state.doc).filter((r) => !cited.has(r.id));
  if (!gone.length) return false;
  if (dispatch) { const tr = state.tr; for (const r of gone) dropRef(tr, r.id); relabelCites(tr, citeStyleOf(tr.doc)); dispatch(tr); }
  return true;
};

/** How many times each bibliography id is cited in the text (links to "#id"). */
export const citeCounts = (doc: PMNode) => {
  const out = new Map<string, number>();
  doc.descendants((n) => { if (n.isText) for (const m of n.marks) if (m.type === S.marks.link && m.attrs.href?.startsWith("#")) { const id = m.attrs.href.slice(1); out.set(id, (out.get(id) ?? 0) + 1); } });
  return out;
};

/** A fresh bibliography id. Random, not "the lowest free b<n>": that reused ids of pruned entries still in the library, and two co-authors adding at once got the same one. */
export const newRefId = () => `b-${Math.random().toString(36).slice(2, 10)}`;

/**
 * Add an entry to the References list (id `id`; `csl` is stored as the entry's CSL-JSON); the list is created if the section is empty.
 * False without a References section or text, or when the citation-key or DOI is already listed (see `hasReference`).
 */
export const addReference = (entry: string | { text: string; csl?: Csl }, id = newRefId()): Command => (state, dispatch) => {
  const { text, csl } = typeof entry === "string" ? { text: entry, csl: undefined } : entry;
  const body = ((csl && cslText(csl)) || text).trim().replace(/\s+/g, " "); // the system's line, however the entry arrived
  let sec: { node: PMNode; pos: number } | undefined;
  state.doc.forEach((n, pos) => { if (n.attrs.role === "doc-bibliography") sec = { node: n, pos }; });
  if (!body || !sec || hasReference(state.doc, csl)) return false;
  if (dispatch) {
    const item = S.nodes.list_item.create({ id, role: "doc-biblioentry", csl: csl ? JSON.stringify(csl) : null }, S.nodes.paragraph.create(null, S.text(body)));
    let list: { node: PMNode; pos: number } | undefined;
    sec.node.forEach((n, off) => { if (n.type === S.nodes.bullet_list) list = { node: n, pos: sec!.pos + 1 + off }; });
    dispatch(list ? state.tr.insert(list.pos + list.node.nodeSize - 1, item).scrollIntoView()
      : state.tr.insert(sec.pos + sec.node.nodeSize - 1, S.nodes.bullet_list.create(null, item)));
  }
  return true;
};

const refItem = (doc: PMNode, id: string) => { let hit: { node: PMNode; pos: number; list: PMNode } | undefined; doc.descendants((n, pos, parent) => { if (n.type === S.nodes.list_item && n.attrs.id === id && n.attrs.role === "doc-biblioentry") { hit = { node: n, pos, list: parent! }; return false; } }); return hit; };

/** Rewrite one reference (its line of text, and its CSL-JSON when it has one). Citations keep pointing at it. */
export const updateReference = (id: string, text: string, csl?: Csl | null): Command => (state, dispatch) => {
  const hit = refItem(state.doc, id), body = ((csl && cslText(csl)) || text).trim().replace(/\s+/g, " ");
  if (!hit || !body) return false;
  if (dispatch) dispatch(state.tr.replaceWith(hit.pos, hit.pos + hit.node.nodeSize, S.nodes.list_item.create({ ...hit.node.attrs, csl: csl ? JSON.stringify(csl) : null }, S.nodes.paragraph.create(null, S.text(body)))));
  return true;
};

/** Delete the entry from the transaction's doc (an emptied list goes too). Leaves its citations alone. */
export const dropRef = (tr: Transaction, id: string) => {
  const hit = refItem(tr.doc, id);
  if (!hit) return tr;
  const only = hit.list.childCount === 1, from = only ? tr.doc.resolve(hit.pos).before() : hit.pos;
  return tr.delete(from, only ? from + hit.list.nodeSize : hit.pos + hit.node.nodeSize);
};

/** Delete a reference; its citations stay as plain text (the link would point nowhere). An emptied list goes too. */
export const removeReference = (id: string): Command => (state, dispatch) => {
  const hit = refItem(state.doc, id);
  if (!hit) return false;
  if (dispatch) {
    const tr = state.tr, link = S.marks.link;
    state.doc.descendants((n, pos) => { if (n.isText && n.marks.some((m) => m.type === link && m.attrs.href === `#${id}`)) tr.removeMark(pos, pos + n.nodeSize, link); });
    dispatch(dropRef(tr, id).setMeta(bibKey, { forget: id }));
  }
  return true;
};

export type CiteStyle = "numeric" | "author-year";
const family = (a: { family?: string; literal?: string }) => a.family || a.literal || "";
/** How a citation to this reference reads in the text: "[3]" or "(Smith & Jones, 2020)". Entries without authors or year stay numeric. */
export function citeLabel(r: { n: number; csl: Csl | null }, style: CiteStyle) {
  const au = ((r.csl?.author as { family?: string; literal?: string }[]) ?? []).map(family).filter(Boolean);
  const year = (r.csl?.issued as { "date-parts"?: unknown[][] } | undefined)?.["date-parts"]?.[0]?.[0];
  if (style === "numeric" || !au.length || !year) return `[${r.n}]`;
  return `(${au.length > 2 ? `${au[0]} et al.` : au.join(" & ")}, ${year})`;
}
/** The style the paper's existing citations use (numeric when there are none): numeric only when they read "[n]", so "Aroyo and Welty (2015)" counts as author-year. */
export function citeStyleOf(doc: PMNode): CiteStyle {
  const ids = new Set(references(doc).map((r) => r.id));
  let out: CiteStyle = "numeric", found = false;
  doc.descendants((n) => { if (found || !n.isText) return; for (const m of n.marks) if (m.type === S.marks.link && ids.has(String(m.attrs.href).slice(1))) { found = true; out = /^\[\d/.test(n.text!) ? "numeric" : "author-year"; } });
  return out;
}
/** Rewrite every citation in the transaction's doc to `style`; only the ones whose text changes. False when none did. */
export const relabelCites = (tr: Transaction, style: CiteStyle) => {
  const refs = new Map(references(tr.doc).map((r) => [r.id, r])), hits: { from: number; to: number; id: string }[] = [];
  tr.doc.descendants((n, pos) => { if (n.isText) for (const m of n.marks) { const r = m.type === S.marks.link && refs.get(String(m.attrs.href).slice(1)); if (r && n.text !== citeLabel(r, style)) hits.push({ from: pos, to: pos + n.nodeSize, id: r.id }); } });
  for (const h of hits.reverse()) tr.replaceWith(h.from, h.to, S.text(citeLabel(refs.get(h.id)!, style), [S.marks.link.create({ href: `#${h.id}` })]));
  return hits.length > 0;
};
/** Rewrite every citation in the text to `style`. */
export const restyleCites = (style: CiteStyle): Command => (state, dispatch) => {
  const tr = state.tr;
  if (!relabelCites(tr, style)) return false;
  dispatch?.(tr);
  return true;
};
/** Select the first citation of a reference, to jump to it. */
export const goToCite = (id: string): Command => (state, dispatch) => {
  let at = -1;
  state.doc.descendants((n, pos) => { if (at < 0 && n.isText && n.marks.some((m) => m.type === S.marks.link && m.attrs.href === `#${id}`)) at = pos; });
  if (at < 0) return false;
  if (dispatch) dispatch(state.tr.setSelection(TextSelection.create(state.doc, at, at + state.doc.nodeAt(at)!.nodeSize)).scrollIntoView());
  return true;
};

/** The bibliography section's heading is the system's, whatever an import or an edit put there. */
export const BIB_HEADING = "References";
type Ref = ReturnType<typeof references>[number];
/** Does a citation's text name this entry? Its first word and year are both in the entry. A "[n]" label never does: with a repeated id it may have been numbered after the other entry. */
const names = (cite: string, r: Ref) => {
  const y = /\d{4}[a-z]?/.exec(cite)?.[0], w = /\p{L}[\p{L}'’-]+/u.exec(cite)?.[0];
  return !!y && !!w && r.text.includes(w) && r.text.includes(y);
};
/**
 * Put the bibliography in order, in `tr`: heading "References"; URLs linked; one entry per id (a repeated id gets a fresh one, and the citations
 * that name that entry follow it); entries in alphabetical order (numbered citations relabelled to match).
 */
export const tidyBib = (tr: Transaction) => {
  const style = citeStyleOf(tr.doc), link = S.marks.link;
  // 1. repeated ids (no positions move: attributes and marks only)
  const seen = new Map<string, Ref>();
  for (const r of references(tr.doc)) {
    const first = seen.get(r.id);
    if (!first) { seen.set(r.id, r); continue; }
    const id = newRefId();
    tr.setNodeAttribute(r.pos, "id", id);
    tr.doc.descendants((n, pos) => {
      if (n.isText && n.marks.some((m) => m.type === link && m.attrs.href === `#${r.id}`) && names(n.text!, r) && !names(n.text!, first))
        tr.removeMark(pos, pos + n.nodeSize, link).addMark(pos, pos + n.nodeSize, link.create({ href: `#${id}` }));
    });
  }
  // 1b. a URL in an entry is always a link (entries added or edited in the panel, and some imports, arrive as plain text)
  for (const r of references(tr.doc)) tr.doc.nodeAt(r.pos)!.descendants((n, p) => {
    if (!n.isText || n.marks.some((m) => m.type === link)) return;
    for (const m of n.text!.matchAll(/https?:\/\/[^\s<>"]*[^\s<>".,;:)\]]/g)) {
      const from = r.pos + 1 + p + m.index!; // + 1: inside the list item
      tr.addMark(from, from + m[0].length, link.create({ href: m[0] }));
    }
  });
  // 2. order, within each list of the section
  const cmp = (a: PMNode, b: PMNode) => a.textContent.localeCompare(b.textContent, undefined, { sensitivity: "base", numeric: true }); // RASH's default: alphabetical, numbered or not
  const sec = () => { let s: { node: PMNode; pos: number } | undefined; tr.doc.forEach((n, pos) => { if (!s && n.attrs.role === "doc-bibliography") s = { node: n, pos }; }); return s; };
  const s = sec();
  if (!s) return;
  s.node.forEach((list, off) => {
    if (list.type !== S.nodes.bullet_list) return;
    const items: PMNode[] = []; list.forEach((li) => items.push(li));
    const sorted = items.slice().sort((a, b) => (a.attrs.role === "doc-biblioentry" && b.attrs.role === "doc-biblioentry" ? cmp(a, b) : 0));
    if (sorted.every((li, i) => li === items[i])) return;
    const from = s.pos + 1 + off + 1; // same size, so later lists keep their offsets
    tr.replaceWith(from, from + list.content.size, sorted);
  });
  if (style === "numeric") relabelCites(tr, style); // numbers follow the order (only stale labels change)
  // 3. the heading (last: it can change sizes)
  const h = sec()!, head = h.node.firstChild!;
  if (head.textContent !== BIB_HEADING || head.childCount > 1 || head.firstChild?.marks.length) tr.replaceWith(h.pos + 2, h.pos + head.nodeSize, S.text(BIB_HEADING));
};
/** Tidy the bibliography now (on open: papers imported or edited before the rules). False when it was already tidy. */
export const tidyReferences: Command = (state, dispatch) => {
  const tr = state.tr; tidyBib(tr);
  if (!tr.docChanged) return false;
  dispatch?.(tr);
  return true;
};

/** Is an entry with this CSL's citation-key or DOI already in the references? (The UI says "already in references".) */
export const hasReference = (doc: PMNode, csl?: Csl) => {
  const doi = (c?: Csl | null) => (typeof c?.DOI === "string" ? c.DOI.toLowerCase() : undefined);
  return !!csl && references(doc).some((r) => (csl["citation-key"] && r.key === csl["citation-key"]) || (doi(csl) && doi(r.csl) === doi(csl)));
};

/** Citations to several references at once: one link per reference, so each stays editable ("[1], [3]"). */
export const insertCites = (ids: string[], style: CiteStyle): Command => (state, dispatch) => {
  const refs = references(state.doc), picked = ids.map((id) => refs.find((r) => r.id === id)).filter((r) => !!r);
  if (!picked.length || !state.selection.$from.parent.type.allowsMarkType(S.marks.link)) return false;
  if (dispatch) {
    const nodes = picked.flatMap((r, i) => [...(i ? [S.text(", ")] : []), S.text(citeLabel(r, style), [S.marks.link.create({ href: `#${r.id}` })])]);
    dispatch(state.tr.replaceSelection(new Slice(Fragment.from(nodes), 0, 0)).scrollIntoView());
  }
  return true;
};

/** What a cross-reference can point to: numbered figures, tables, listings and sections, with the label the link will read. */
export const xrefTargets = (doc: PMNode) => {
  const sec: number[] = [];
  return outline(doc).flatMap((it): (OutlineItem & { label: string })[] => {
    if (it.n) return [{ ...it, label: `${it.kind === "table" ? "Table" : it.kind === "listing" ? "Listing" : "Figure"} ${it.n}` }];
    if (it.kind !== "section") return [];
    sec.length = it.depth + 1; sec[it.depth] = (sec[it.depth] ?? 0) + 1;
    return [{ ...it, label: `Section ${Array.from(sec, (n) => n ?? 1).join(".")}` }];
  });
};
/** Replace from..to with a link to a figure, table, listing or section. A target without an id gets one, so the link has something to point to. */
export const setXref = (tr: Transaction, it: OutlineItem, label: string, from: number, to = from) => {
  const id = it.id ?? `${it.kind === "section" ? "s" : it.kind.slice(0, 3)}-${Math.random().toString(36).slice(2, 8)}`;
  if (!it.id) tr.setNodeAttribute(it.pos, "id", id);
  return tr.replaceWith(from, to, S.text(label, [S.marks.link.create({ href: `#${id}` })]));
};
/** Insert a cross-reference at the cursor. */
export const insertXref = (it: OutlineItem, label: string): Command => (state, dispatch) => {
  if (!state.selection.$from.parent.type.allowsMarkType(S.marks.link)) return false;
  if (dispatch) dispatch(setXref(state.tr, it, label, state.selection.from, state.selection.to).scrollIntoView());
  return true;
};
