"use client";
// The right-click menu of the page: comment / suggest / format / clipboard, plus accept/reject/reply on a change or comment. Shift+right-click keeps the browser's menu.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { TextSelection, NodeSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { count, visibleText } from "@writeditor/rash";
import { notify } from "@/lib/notify";
import { blockedByCompare, COMPARE_MSG } from "@/lib/compare";
import { suggestDeletion } from "@/lib/suggest";
import { menuGroups, menuPlace, suggestable, type Item, type Target } from "@/lib/ui-placement";

export type Cap = { edit: boolean; comment: boolean };
/** `inline`: the click was in text (formatting applies). Otherwise it was on a figure (`fig`, selected as a whole) or on a gap between blocks. */
export type MenuState = { x: number; y: number; target: Target; id?: string; rich: boolean; table: boolean; inline: boolean; fig: boolean };

const WORD = /[\p{L}\p{N}_'’-]/u;
/** Decide whether the page's own menu opens for this right-click. If it does, prevent the native one, and select the word under the pointer when the click is outside the selection. */
export function openEditorMenu(view: EditorView | null, cap: Cap, e: React.MouseEvent): MenuState | null {
  if (!view || e.shiftKey || !(cap.edit || cap.comment) || !view.dom.contains(e.target as Node)) return null;
  const table = !!(e.target as Element).closest("td, th");
  const hit = view.posAtCoords({ left: e.clientX, top: e.clientY }), sel = view.state.selection;
  if (!hit) return null;
  const $h = view.state.doc.resolve(hit.pos);
  if (!$h.parent.inlineContent) { // an image, a figure's frame or a gap between blocks: the menu still opens, with what applies (a figure is selected whole, so it can be commented, cut or copied)
    const figEl = (e.target as Element).closest("figure"), p = figEl ? view.posAtDOM(figEl, 0) - 1 : -1, fig = p >= 0 && view.state.doc.nodeAt(p)?.type.name === "figure";
    if (fig && !(sel instanceof NodeSelection && sel.from === p)) view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, p)));
    e.preventDefault();
    return { x: e.clientX, y: e.clientY, table: false, rich: false, inline: false, fig, target: "text" };
  }
  const inside = hit.pos >= sel.from && hit.pos <= sel.to && !sel.empty && !(sel instanceof NodeSelection);
  if (!inside) {
    let tr = view.state.tr.setSelection(TextSelection.near($h)), { parent, parentOffset } = $h;
    const t = parent.textBetween(0, parent.content.size, undefined, "￼");
    let a = parentOffset, b = parentOffset;
    while (a > 0 && WORD.test(t[a - 1])) a--;
    while (b < t.length && WORD.test(t[b])) b++;
    if (b > a) tr = view.state.tr.setSelection(TextSelection.create(view.state.doc, $h.start() + a, $h.start() + b));
    view.dispatch(tr);
  }
  const { $from, from, to } = view.state.selection, el = (e.target as Element).closest("[data-suggest],[data-comment]");
  const rich = suggestable($from.depth ? $from.node(1).type.name : "", { inlineContent: $from.parent.inlineContent, code: !!$from.parent.type.spec.code }, view.state.doc.rangeHasMark(from, to, view.state.schema.marks.math) || $from.marks().some((m) => m.type.name === "math"));
  e.preventDefault();
  return { x: e.clientX, y: e.clientY, table, rich, inline: true, fig: false, target: el?.hasAttribute("data-suggest") ? "suggestion" : el ? "comment" : "text", id: el?.getAttribute("data-suggest") ?? el?.getAttribute("data-comment") ?? undefined };
}

const LABEL: Record<Item, [string, string?]> = {
  accept: ["Accept"], reject: ["Reject"], reply: ["Reply"], resolve: ["Resolve"], comment: ["Comment", "Ctrl+Alt+M"], suggestEdit: ["Suggest edit"], suggestDelete: ["Suggest deletion"],
  bold: ["Bold", "Ctrl+B"], italic: ["Italic", "Ctrl+I"], link: ["Link…"], cut: ["Cut", "Ctrl+X"], copy: ["Copy", "Ctrl+C"], paste: ["Paste", "Ctrl+V"],
};

const LOCKED: Item[] = ["accept", "reject", "resolve", "comment", "suggestEdit", "suggestDelete"]; // off while a comparison is open

export default function EditorMenu({ view, cap, menu, close, actions, table, send, comparing = false }: {
  comparing?: boolean;
  view: EditorView | null; cap: Cap; menu: MenuState | null; close: () => void;
  /** accept(id), reject(id), reply(id), resolve(id), comment, suggestEdit, bold, italic, link live in the Workspace */
  actions: Partial<Record<Item, (id?: string) => void>>;
  table: { label: string; run: () => void; danger?: boolean }[];
  /** REST for roles that cannot write the document (commenters) */
  send: (path: string, body: unknown) => Promise<boolean>;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  useLayoutEffect(() => {
    if (!menu || !box.current) return setPos(null);
    const r = box.current.getBoundingClientRect();
    setPos(menuPlace(menu.x, menu.y, { w: r.width, h: r.height }, { w: innerWidth, h: innerHeight }));
    box.current.querySelector<HTMLElement>("[role=menuitem]")?.focus();
  }, [menu]);
  // Focus goes back to the page however the menu went away (Esc, a pick, a click elsewhere that took no focus).
  useEffect(() => () => { const a = document.activeElement; if (!a || a === document.body || box.current?.contains(a)) view?.focus(); }, [menu]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!menu || !view) return null;

  const clip = async (item: Item) => {
    view.focus();
    if (item === "paste") {
      try { view.pasteText(await navigator.clipboard.readText()); } catch { notify("Use Ctrl+V to paste", "info"); }
    } else if (!document.execCommand(item)) notify(`Use Ctrl+${item === "copy" ? "C" : "X"}`, "info");
  };
  const suggestDelete = () => {
    const { from, to } = view.state.selection;
    if (cap.edit) { if (!suggestDeletion(view.state, view.dispatch, view)) notify("This text cannot carry a suggestion", "info"); view.focus();
    } else send("suggestions", { quote: view.state.doc.textBetween(from, to, " "), replacement: "" }).then((ok) => ok || notify("Could not send the suggestion"));
  };
  const pick = (item: Item) => {
    close();
    if (comparing && LOCKED.includes(item) && blockedByCompare(true)) return;
    const id = menu.id;
    if (item === "suggestDelete") suggestDelete();
    else if (item === "cut" || item === "copy" || item === "paste") clip(item);
    else actions[item]?.(id);
  };
  const key = (e: React.KeyboardEvent) => {
    const items = [...box.current!.querySelectorAll<HTMLElement>("[role=menuitem]")], i = items.indexOf(document.activeElement as HTMLElement);
    const go = (n: number) => { e.preventDefault(); items[(n + items.length) % items.length]?.focus(); };
    if (e.key === "ArrowDown") go(i + 1); else if (e.key === "ArrowUp") go(i - 1);
    else if (e.key === "Home") go(0); else if (e.key === "End") go(-1);
    else if (e.key === "Escape") { e.preventDefault(); close(); }
    else if (e.key === "Tab") { e.preventDefault(); close(); }
  };
  const { from: sf, to: st } = view.state.selection;
  const sel = menu.inline && sf < st ? count(visibleText(view.state.doc.cut(sf, st))) : null; // what the reader sees: suggested deletions out, suggested insertions in
  const groups: ReactNode[][] = menuGroups(menu.target, { ...cap, comment: cap.comment && (menu.inline || menu.fig) }, menu.rich, menu.inline).map((g) => g.map((it) => (
    <button key={it} type="button" role="menuitem" tabIndex={-1} onClick={() => pick(it)} aria-disabled={comparing && LOCKED.includes(it) || undefined} title={comparing && LOCKED.includes(it) ? COMPARE_MSG : undefined} className={`flex items-center justify-between gap-6 rounded-none px-3 py-1.5 text-left hover:bg-accent-soft focus:bg-accent-soft focus:outline-none ${comparing && LOCKED.includes(it) ? "opacity-50" : ""}`}>
      <span>{LABEL[it][0]}</span>{LABEL[it][1] && <span className="text-xs text-muted">{LABEL[it][1]}</span>}
    </button>)));
  if (menu.table && table.length) groups.unshift(table.map((t) => (
    <button key={t.label} type="button" role="menuitem" tabIndex={-1} onClick={() => { close(); t.run(); }} className={`truncate rounded-none px-3 py-1.5 text-left hover:bg-accent-soft focus:bg-accent-soft focus:outline-none ${t.danger ? "text-danger" : ""}`}>{t.label}</button>)));
  return createPortal(
    <div ref={box} role="menu" aria-label="Edit" onKeyDown={key} onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }} onContextMenu={(e) => e.preventDefault()}
      className="no-print fixed z-30 flex w-60 flex-col overflow-hidden rounded-md border border-line bg-surface text-sm shadow-xl" style={{ left: pos?.x ?? menu.x, top: pos?.y ?? menu.y, visibility: pos ? "visible" : "hidden" }}>
      {sel && <div role="status" className="border-b border-line px-3 py-1.5 text-xs text-muted">{sel.words} {sel.words === 1 ? "word" : "words"}, {sel.chars} characters ({sel.charsNoSpace} without spaces)</div>}
      {groups.map((g, i) => <div key={i} role="group" className={`flex flex-col py-1 ${i ? "border-t border-line" : ""}`}>{g}</div>)}
    </div>, document.body);
}
