"use client";
// A small pill over a settled text selection: Comment. (Suggestions are made in Suggesting mode, from the right-click menu, or the palette.)
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { EditorView } from "prosemirror-view";
import { popPlace, pillVisible } from "@/lib/ui-placement";

const SIZE = { w: 110, h: 34 }, SETTLE = 250;
const svg = (d: string) => <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
const COMMENT = "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z";
const onPill = (e: Event) => !!(e.target as Element | null)?.closest?.("[data-selection-bar]"); // a press on the pill itself must not hide it, or the click never lands

export default function SelectionBar({ view, canComment, menuOpen, onComment }: { view: EditorView | null; canComment: boolean; menuOpen: boolean; onComment: () => void }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const st = useRef({ down: false, dismissed: "", timer: 0 as unknown as ReturnType<typeof setTimeout> });
  const props = useRef({ view, canComment, menuOpen }); props.current = { view, canComment, menuOpen };

  useEffect(() => {
    const s = st.current;
    const check = () => {
      const { view: v, canComment: c, menuOpen: m } = props.current, sel = v?.state.selection;
      const ds = window.getSelection();
      if (!v || !sel || !ds?.rangeCount) return setAt(null);
      const { from, to, empty } = sel;
      const ok = pillVisible({ comment: c, collapsed: empty, mouseDown: s.down, menuOpen: m, dismissed: s.dismissed === `${from}-${to}`,
        focused: v.hasFocus() || (!v.editable && v.dom.contains(ds.anchorNode)) }); // a read-only view (commenters) never takes focus: its selection is enough
      const r = ok && ds.getRangeAt(0).getBoundingClientRect();
      setAt(r && (r.width || r.height) ? popPlace(r, SIZE, { w: innerWidth, h: innerHeight }) : null);
    };
    const later = () => { clearTimeout(s.timer); s.timer = setTimeout(check, SETTLE); };
    const hide = () => { clearTimeout(s.timer); setAt(null); };
    const down = (e: Event) => { if (onPill(e)) return; s.down = true; hide(); };
    const up = (e: Event) => { if (onPill(e)) return; s.down = false; later(); };
    const keys = (e: KeyboardEvent) => {
      if (e.key === "Escape") { const sel = props.current.view?.state.selection; if (sel) s.dismissed = `${sel.from}-${sel.to}`; return hide(); }
      if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key !== "Shift") hide(); // typing, or moving the selection: show again once it settles
    };
    const ev: [EventTarget, string, EventListener, boolean?][] = [[document, "selectionchange", later], [window, "mousedown", down, true], [window, "mouseup", up, true], [window, "keydown", keys as EventListener, true], [window, "scroll", hide, true], [window, "resize", hide]];
    ev.forEach(([t, n, f, c]) => t.addEventListener(n, f, c));
    return () => { clearTimeout(s.timer); ev.forEach(([t, n, f, c]) => t.removeEventListener(n, f, c)); };
  }, []);
  useEffect(() => { if (menuOpen) setAt(null); }, [menuOpen]);
  // A scroll/keyup that ends should bring the pill back: keyup after shift+arrows.
  useEffect(() => { const k = () => document.dispatchEvent(new Event("selectionchange")); window.addEventListener("keyup", k, true); return () => window.removeEventListener("keyup", k, true); }, []);

  if (!at || !canComment) return null;
  const go = (f: () => void) => { const s = props.current.view?.state.selection; if (s) st.current.dismissed = `${s.from}-${s.to}`; setAt(null); f(); };
  const btn = "flex h-7 items-center gap-1.5 rounded-md px-2 text-[13px] text-ink hover:bg-accent-soft";
  return createPortal(
    <div role="toolbar" aria-label="Selection actions" data-selection-bar className="no-print fixed z-30 flex items-center gap-0.5 rounded-lg border border-line bg-surface p-0.5 shadow-lg" style={{ left: at.x, top: at.y, height: SIZE.h }} onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}>
      <button type="button" title="Comment on the selection (Ctrl+Alt+M)" onClick={() => go(onComment)} className={btn}>{svg(COMMENT)}Comment</button>
    </div>, document.body);
}
