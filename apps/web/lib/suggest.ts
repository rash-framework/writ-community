// Suggesting mode (track changes), stored as W3C Web Annotations. Local typing is rewritten into suggest_ins / suggest_del marks.
import { Plugin, PluginKey, TextSelection, type Command, type Transaction, type EditorState } from "prosemirror-state";
import { ReplaceStep, ReplaceAroundStep, Mapping } from "prosemirror-transform";
import type { Node as PMNode } from "prosemirror-model";
import { ySyncPluginKey } from "y-prosemirror";
import { schema as S, acceptSuggestion as acceptSuggestionTr, rejectSuggestion as rejectSuggestionTr } from "@writeditor/rash";
import { notify } from "./notify.ts";

type SS = { on: boolean; actor: string };
export const suggestKey = new PluginKey<SS>("suggest");
const INS = S.marks.suggest_ins, DEL = S.marks.suggest_del;
export const suggestState = (s: EditorState) => suggestKey.getState(s) ?? { on: false, actor: "" };
/** Turn Suggesting on/off for this editor (local only), naming who the suggestions are by. */
export const setSuggest = (tr: Transaction, on: boolean, actor: string) => tr.setMeta(suggestKey, { on, actor });

/** Mod-Alt-s */
export const toggleSuggest: Command = (s, d) => { const { on, actor } = suggestState(s); d?.(setSuggest(s.tr, !on, actor)); return true; };

const isLocal = (tr: Transaction) => { const y = tr.getMeta(ySyncPluginKey); return !y?.isChangeOrigin && !y?.isUndoRedoOperation && !tr.getMeta(suggestKey)?.skip; };
const forced = (tr: Transaction) => !!tr.getMeta(suggestKey)?.force;
/** Body text that can carry suggestions: not the header, code, display math or inline math. */
const tracked = (doc: PMNode, from: number, to = from) => {
  const $f = doc.resolve(from);
  return $f.depth > 0 && $f.node(1).type === S.nodes.section && $f.parent.type.allowsMarkType(INS) && !doc.rangeHasMark(from, to, S.marks.math) && !$f.marks().some((m) => m.type === S.marks.math);
};
const structural = (doc: PMNode, s: ReplaceStep) => {
  const $f = doc.resolve(s.from), $t = doc.resolve(s.to);
  let inline = true;
  s.slice.content.forEach((n) => { if (!n.isInline) inline = false; });
  return !(inline && s.slice.openStart === 0 && s.slice.openEnd === 0 && $f.sameParent($t) && $f.parent.inlineContent);
};
const uid = () => `s-${Math.random().toString(36).slice(2, 8)}`; // old papers keep their unprefixed ids

export const suggestMode = new Plugin<SS>({
  key: suggestKey,
  state: {
    init: () => ({ on: false, actor: "" }),
    apply(tr, prev) { const m = tr.getMeta(suggestKey); return m && "on" in m ? { on: m.on, actor: m.actor ?? prev.actor } : prev; },
  },
  // Structure (split/join/delete blocks, nodes) cannot be a suggestion: refuse it.
  filterTransaction(tr, state) {
    if (!tr.docChanged || !isLocal(tr) || !(suggestState(state).on || forced(tr))) return true;
    const bad = tr.steps.some((s, i) => s instanceof ReplaceAroundStep || (s instanceof ReplaceStep && (tracked(tr.docs[i], s.from) || tracked(tr.docs[i], s.to)) && structural(tr.docs[i], s)));
    if (bad) notify("Switch to Editing to change structure", "info");
    return !bad;
  },
  appendTransaction(trs, old, state) {
    const { on, actor } = suggestState(state), by = actor || "Someone";
    if (!trs.some((t) => t.docChanged) || !trs.every((t) => !t.docChanged || isLocal(t)) || !(on || trs.some(forced))) return null;
    const steps: { s: ReplaceStep; doc: PMNode; j: number }[] = [], maps = trs.flatMap((t) => t.mapping.maps);
    let j = 0;
    for (const t of trs) t.steps.forEach((s, i) => { if (s instanceof ReplaceStep && tracked(t.docs[i], s.from, s.to)) steps.push({ s, doc: t.docs[i], j }); j++; });
    if (!steps.length) return null;
    const fix = state.tr, at = new Date().toISOString(), ownMark = (n: PMNode | null | undefined, type: typeof INS) => n?.marks.find((m) => m.type === type && m.attrs.by === by);
    for (const { s, doc, j } of steps) {
      const rest = new Mapping(maps.slice(j + 1)), m = (p: number, a: number) => fix.mapping.map(p, a);
      const size = s.slice.content.size, a = rest.map(s.from, 1), b = rest.map(s.from + size, -1), P = size ? a : rest.map(s.from, -1);
      const keep: PMNode[] = []; let fresh = false;
      doc.slice(s.from, s.to).content.forEach((n) => {
        if (ownMark(n, INS)) return; // your own suggested text: really deleted
        if (n.marks.some((k) => k.type === INS || k.type === DEL)) keep.push(n); // already a suggestion: stays as it is
        else { fresh = true; keep.push(n); }
      });
      const $P = state.doc.resolve(P), $a = state.doc.resolve(a), $b = state.doc.resolve(b), type = size ? INS : DEL;
      const near = size ? [$a.nodeBefore, $b.nodeAfter] : [$P.nodeBefore, $P.nodeAfter];
      const attrs = (size && fresh ? null : near.map((n) => ownMark(n, type)).find(Boolean)?.attrs) ?? { id: uid(), by, at }; // reusing the whole mark keeps the run one node
      if (size) fix.addMark(m(a, 1), m(b, -1), INS.create(attrs));
      if (keep.length) {
        const nodes = keep.map((n) => n.marks.some((k) => k.type === INS || k.type === DEL) ? n : n.mark(DEL.create(attrs).addToSet(n.marks)));
        const p = m(P, -1), len = nodes.reduce((x, n) => x + n.nodeSize, 0);
        fix.insert(p, nodes);
        // Backspace/cut leave the cursor before the kept run; forward Delete steps over it.
        if (!size) fix.setSelection(TextSelection.create(fix.doc, old.selection.empty && old.selection.from === s.from ? p + len : p));
      }
    }
    return fix.steps.length ? fix.setMeta(suggestKey, { skip: true }) : null;
  },
});

/** Selection -> suggested deletion plus suggested insertion of `text`, sharing one id. Works whatever the mode. */
export const suggestReplace = (text: string): Command => (state, dispatch) => {
  const { from, to } = state.selection;
  if (from === to || !text || !tracked(state.doc, from, to)) return false;
  const tr = state.tr.insertText(text, from, to).setMeta(suggestKey, { force: true });
  if (dispatch) dispatch(tr);
  return true;
};

/** Selection -> suggested deletion (the text stays, marked). Works whatever the mode. */
export const suggestDeletion: Command = (state, dispatch) => {
  const { from, to } = state.selection;
  if (from === to || !tracked(state.doc, from, to)) return false;
  dispatch?.(state.tr.delete(from, to).setMeta(suggestKey, { force: true }));
  return true;
};

export type Suggestion = { id: string; by: string; at: string; ins: string; del: string; pos: number; agent: boolean };
export function suggestionList(doc: PMNode): Suggestion[] {
  const m = new Map<string, Suggestion>();
  doc.descendants((n, pos) => {
    if (!n.isInline) return;
    for (const k of n.marks) if (k.type === INS || k.type === DEL) {
      const s = m.get(k.attrs.id) ?? { id: k.attrs.id, by: k.attrs.by, at: k.attrs.at, ins: "", del: "", pos, agent: !!k.attrs.agent };
      s[k.type === INS ? "ins" : "del"] += n.text ?? ""; m.set(s.id, s);
    }
  });
  return [...m.values()];
}

// Accept/reject: rash does the marks and prunes blocks the operation empties. Plain attributed edits by whoever clicks; "all" is one transaction (one undo step).
const settle = (ids: (state: EditorState) => string[], accept: boolean): Command => (state, dispatch) => {
  const tr = state.tr.setMeta(suggestKey, { skip: true });
  let any = false;
  for (const id of ids(state)) any = !!(accept ? acceptSuggestionTr : rejectSuggestionTr)(tr, id) || any;
  if (any && dispatch) dispatch(tr);
  return any;
};
const everyId = (s: EditorState) => [...new Set(suggestionList(s.doc).map((x) => x.id))];
export const acceptSuggestion = (id: string) => settle(() => [id], true), rejectSuggestion = (id: string) => settle(() => [id], false);
export const acceptIds = (ids: string[]) => settle(() => ids, true), rejectIds = (ids: string[]) => settle(() => ids, false);
export const acceptAll = settle(everyId, true), rejectAll = settle(everyId, false);
