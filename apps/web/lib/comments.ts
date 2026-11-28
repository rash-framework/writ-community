// Comments, review threads and the text <-> card link.
import { Plugin, PluginKey, NodeSelection, type Command, type EditorState, type Transaction } from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";
import type { Node as PMNode } from "prosemirror-model";
import type * as Y from "yjs";
import { schema as S, threads, discussion, type Annotation } from "@writeditor/rash";
import { suggestionList } from "./suggest.ts";

export type Role = "owner" | "editor" | "commenter" | "viewer";
/** What a role may do: editors change the paper and settle suggestions/threads; commenters comment, reply and suggest (through REST); viewers only read. */
export const caps = (role: Role = "editor") => ({ edit: role === "owner" || role === "editor", comment: role !== "viewer" });

export type Ann = Annotation; // rash's shape, shared with the server
export const ANNOTATIONS = "annotations";
const COMMENT = S.marks.comment, INS = S.marks.suggest_ins, DEL = S.marks.suggest_del;
const uid = () => Math.random().toString(36).slice(2, 8);

/** The suggestion or comment id behind a clicked element (ins/del[data-suggest], span[data-comment]), or null. */
export const clickedId = (el: Element | null | undefined) => { const m = el?.closest?.("[data-suggest],[data-comment]"); return (m?.getAttribute("data-suggest") ?? m?.getAttribute("data-comment") ?? null)?.split(" ")[0] ?? null; }; // shortcut: a figure with several comments opens the first; upgrade with a picker

/** Text range covered by every mark with this id (suggestion or comment). */
export function rangeOf(doc: PMNode, id: string) {
  let from = -1, to = -1;
  doc.descendants((n, pos) => {
    if ((n.isInline && n.marks.some((k) => k.attrs.id === id && (k.type === INS || k.type === DEL || k.type === COMMENT))) || String(n.attrs.comment ?? "").split(" ").includes(id)) { if (from < 0) from = pos; to = pos + n.nodeSize; } // a figure carries its own comments
  });
  return from < 0 ? null : { from, to };
}

// The card/text link: clicking a highlight (or a card) makes its id active; the active one is drawn stronger.
type Focus = { active: string | null; draft: { from: number; to: number } | null };
export const focusKey = new PluginKey<Focus>("reviewFocus");
export const activeId = (s: EditorState) => focusKey.getState(s)?.active ?? null;
export const setActive = (tr: Transaction, id: string | null) => tr.setMeta(focusKey, { active: id });
/** The text a comment/suggestion draft in the panel is about: drawn like the active card's text, and kept in place while others edit. */
export const draftRange = (s: EditorState) => focusKey.getState(s)?.draft ?? null;
export const setDraftRange = (tr: Transaction, draft: { from: number; to: number } | null) => tr.setMeta(focusKey, { draft });
export const reviewFocus = new Plugin<Focus>({
  key: focusKey,
  state: {
    init: () => ({ active: null, draft: null }),
    apply: (tr, prev) => { const m = tr.getMeta(focusKey), d = prev.draft && tr.docChanged ? { from: tr.mapping.map(prev.draft.from), to: tr.mapping.map(prev.draft.to, -1) } : prev.draft; return { ...prev, draft: d, ...m }; },
  },
  props: {
    handleClick(view, _pos, e) {
      const id = clickedId(e.target as Element);
      if (id !== activeId(view.state)) view.dispatch(setActive(view.state.tr, id));
      return false; // the cursor still lands where you clicked
    },
    decorations(state) {
      const id = activeId(state), r = id && rangeOf(state.doc, id), d = draftRange(state);
      const ds = [r || null, d].filter((x): x is { from: number; to: number } => !!x && x.to > x.from).map((x) => Decoration.inline(x.from, x.to, { class: "rv-active" }));
      return ds.length ? DecorationSet.create(state.doc, ds) : null;
    },
  },
});

/** Mod-Alt-m: the page owns the prompt and the role (commenters go through REST), so the keymap only asks it. */
export const commentKey: Command = () => { document.dispatchEvent(new CustomEvent("writ-comment")); return true; };

/** Alt-ArrowDown / Alt-ArrowUp: step to the next / previous open item; the page owns the card list, so the keymap only asks it. */
export const stepKey = (dir: 1 | -1): Command => () => { document.dispatchEvent(new CustomEvent("writ-step", { detail: dir })); return true; };

/** Quote selector for the selection: ~32 characters of context either side. */
export function quoteOf(doc: PMNode, from: number, to: number) {
  const $f = doc.resolve(from), $t = doc.resolve(to); // context stays inside the block, like the exported quote
  return { type: "TextQuoteSelector" as const, exact: doc.textBetween(from, to, " "), prefix: $f.parent.textBetween(Math.max(0, $f.parentOffset - 32), $f.parentOffset), suffix: $t.parent.textBetween($t.parentOffset, Math.min($t.parent.content.size, $t.parentOffset + 32)) };
}
const entry = (actor: string, text: string, p: Partial<Ann>): Ann => ({
  id: "", motivation: "commenting", creator: { type: "Person", name: actor, id: actor }, created: new Date().toISOString(), body: { type: "TextualBody", value: text }, target: {}, ...p,
});

/** Comment on the selection: a `comment` mark plus the thread's root in the shared map. For editors; commenters post through REST. */
export const addComment = (map: Y.Map<Ann>, actor: string, text: string): Command => (state, dispatch) => {
  const { from, to, empty } = state.selection;
  if (empty || !text.trim()) return false;
  // Any selection can be commented on, across paragraphs, cells and the header. The mark goes on every piece of text in it that can carry one
  // (one comment id on many pieces, as a comment over bold and plain text is already).
  const id = `c-${uid()}`, { $from } = state.selection;
  // An image or a listing cannot carry a text mark, so a comment on one (the image selected, or the cursor in the code) sits on its figure, which has an id the stored comment points at.
  let fp = -1;
  if (state.selection instanceof NodeSelection && state.selection.node.type.name === "figure") fp = from;
  else for (let d = $from.depth; d > 0 && fp < 0; d--) { const k = $from.node(d).type.name; if (k === "figcaption") break; if (k === "figure") fp = $from.before(d); }
  const fig = fp < 0 ? null : state.doc.nodeAt(fp);
  const onFigure = !!fig && ["image", "code_block"].includes(fig.firstChild?.type.name ?? "");
  // Otherwise any selection can be commented on, across paragraphs, cells and the header: the mark goes on every piece of text in it that can carry one (one id on many pieces).
  const tr = onFigure ? state.tr : state.tr.addMark(from, to, COMMENT.create({ id }));
  let marked = onFigure, target: Ann["target"] = { selector: quoteOf(state.doc, from, to) };
  if (!onFigure) tr.doc.nodesBetween(from, to, (n) => { if (n.marks.some((m) => m.type === COMMENT && m.attrs.id === id)) marked = true; });
  if (onFigure) {
    const fid = fig!.attrs.id ?? `fig-${uid()}`;
    tr.setNodeAttribute(fp, "id", fid).setNodeAttribute(fp, "comment", [fig!.attrs.comment, id].filter(Boolean).join(" "));
    target = { source: `#${fid}` };
  }
  if (!marked) return false;
  if (dispatch) {
    map.set(id, entry(actor, text.trim(), { id, target, "writ:status": "open" }));
    dispatch(tr);
  }
  return true;
};
export const reply = (map: Y.Map<Ann>, actor: string, parent: string, text: string) => { const id = `r-${uid()}`; if (text.trim()) map.set(id, entry(actor, text.trim(), { id, motivation: "replying", target: { id: parent } })); };
export const setStatus = (map: Y.Map<Ann>, id: string, status: "open" | "resolved") => { const a = map.get(id); if (a) map.set(id, { ...a, "writ:status": status }); };

/** Change the text of a comment or reply (the caller checks it is the author's own). */
export const editComment = (map: Y.Map<Ann>, id: string, text: string) => { const a = map.get(id); if (a && text.trim()) map.set(id, { ...a, body: { ...a.body, value: text.trim() } }); };
/** Delete a comment thread (or one reply): its highlight leaves the page, and the thread's replies go with it. */
export const removeComment = (map: Y.Map<Ann>, id: string): Command => (state, dispatch) => {
  if (dispatch) {
    const tr = state.tr;
    state.doc.descendants((n, pos) => {
      if (n.isText) n.marks.filter((m) => m.type === COMMENT && m.attrs.id === id).forEach((m) => tr.removeMark(pos, pos + n.nodeSize, m));
      else if (n.attrs.comment) { const left = String(n.attrs.comment).split(" ").filter((x) => x !== id).join(" "); if (left !== n.attrs.comment) tr.setNodeAttribute(pos, "comment", left || null); }
    });
    for (const [k, a] of [...map.entries()]) if (k === id || a.target?.id === id) map.delete(k);
    dispatch(tr);
  }
  return true;
};

export type Card = {
  kind: "suggestion" | "comment"; id: string; pos: number; by: string; at: string; agent: boolean; ins: string; del: string; quote: string; text: string; resolved: boolean; replies: Ann[];
};
/** Suggestions and comment threads of the paper in document order, each with its replies (oldest first). */
export function cards(doc: PMNode, anns: Record<string, Ann>): Card[] {
  const out: Card[] = suggestionList(doc).map((s) => ({ kind: "suggestion", id: s.id, pos: s.pos, by: s.by, at: s.at, agent: s.agent, ins: s.ins, del: s.del, quote: "", text: "", resolved: false, replies: discussion(anns, s.id) }));
  for (const { root: a, replies } of threads(anns)) out.push({ kind: "comment", id: a.id, pos: rangeOf(doc, a.id)?.from ?? Infinity, by: a.creator?.name ?? "", at: a.created, agent: a.creator?.type === "Software", ins: "", del: "", quote: a.target?.selector?.exact ?? (a.target?.source ? "Figure" : ""), text: a.body?.value ?? "", resolved: a["writ:status"] === "resolved", replies });
  return out.sort((a, b) => a.pos - b.pos);
}

/** Authenticated POST for commenters (their websocket is read-only). */
export async function post(api: string, access: string, paper: string, path: string, body: unknown) {
  const r = await fetch(`${api}/api/papers/${paper}/${path}`, { method: "POST", headers: { "X-Writ-Session": access }, body: JSON.stringify(body) }).catch(() => null);
  return !!r?.ok;
}

export type Filter = "all" | "suggestions" | "comments" | "mine" | "agents";
export const FILTERS: [Filter, string][] = [["all", "All"], ["suggestions", "Suggestions"], ["comments", "Comments"], ["mine", "Yours"], ["agents", "Agents"]];
/** Cards a filter chip keeps. "Mine" = written by `me` (display name) as a human, so an agent of the same name is not mine. */
export const filterCards = (cs: Card[], f: Filter, me: string) => cs.filter((c) => f === "all" || (f === "suggestions" ? c.kind === "suggestion" : f === "comments" ? c.kind === "comment" : f === "mine" ? c.by === me && !c.agent : c.agent));
/** The id after (dir 1) or before (-1) `from` among open cards in order, wrapping. With no usable `from`, the first (or last). */
export function stepId(cs: Card[], from: string | null, dir: 1 | -1): string | null {
  const open = cs.filter((c) => !c.resolved), i = open.findIndex((c) => c.id === from);
  if (!open.length) return null;
  return open[i < 0 ? (dir > 0 ? 0 : open.length - 1) : (i + dir + open.length) % open.length].id;
}
/** Where the selection goes after settling `id`: the next open item, else the previous one, else none. */
export function afterSettle(cs: Card[], id: string): string | null {
  const open = cs.filter((c) => !c.resolved), i = open.findIndex((c) => c.id === id);
  return (open[i + 1] ?? open[i - 1])?.id ?? null;
}
/** The one author of these suggestions, or null when there are none or several. */
export const soleAuthor = (cs: Card[]) => { const by = new Set(cs.filter((c) => c.kind === "suggestion").map((c) => c.by)); return by.size === 1 ? [...by][0] : null; };
/** Replace / Delete / Insert, from which of the two runs a suggestion has. */
export const sugKind = (c: { ins: string; del: string }) => c.ins && c.del ? "Replace" : c.del ? "Delete" : "Insert";
/** "5 min ago", "yesterday", else the date. */
export function ago(iso: string, now = Date.now()) {
  const t = Date.parse(iso); if (!t) return "";
  const m = Math.floor((now - t) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.floor(m / 60)} h ago` : m < 2880 ? "yesterday" : new Date(t).toLocaleDateString();
}
