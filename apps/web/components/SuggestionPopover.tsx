"use client";
// Click a suggested insertion or deletion in the text: who suggested it, with Accept / Reject (editors) and Reply.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { EditorView } from "prosemirror-view";
import { suggestionList } from "@/lib/suggest";
import { popPlace, type Rect } from "@/lib/ui-placement";

const SIZE = { w: 230, h: 76 };
export default function SuggestionPopover({ view, cap, onReply, onSettle }: { view: EditorView | null; cap: { edit: boolean; comment: boolean }; onReply: (id: string) => void; onSettle: (id: string, accept: boolean) => void }) {
  const [open, setOpen] = useState<{ id: string; r: Rect } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const dom = view?.dom;
    if (!dom) return;
    const click = (e: MouseEvent) => {
      const el = (e.target as Element).closest("ins[data-suggest], del[data-suggest]");
      if (!el) return setOpen(null);
      const r = el.getBoundingClientRect();
      setOpen({ id: el.getAttribute("data-suggest")!, r: { left: r.left, right: r.right, top: r.top, bottom: r.bottom } });
    };
    const away = (e: Event) => { if (!box.current?.contains(e.target as Node)) setOpen(null); };
    const close = () => setOpen(null), scroll = (e: Event) => { if ((e.target as Node).contains?.(dom)) close(); }; // a scroll of the page, not of the sidebar
    dom.addEventListener("click", click);
    window.addEventListener("mousedown", away, true);
    window.addEventListener("keydown", close, true);
    window.addEventListener("scroll", scroll, true);
    window.addEventListener("resize", close);
    return () => { dom.removeEventListener("click", click); window.removeEventListener("mousedown", away, true); window.removeEventListener("keydown", close, true); window.removeEventListener("scroll", scroll, true); window.removeEventListener("resize", close); };
  }, [view]);
  const s = open && view && suggestionList(view.state.doc).find((x) => x.id === open.id);
  if (!open || !view || !s) return null;
  const p = popPlace(open.r, SIZE, { w: innerWidth, h: innerHeight }, "below"), btn = "rounded-md px-2 py-1 text-[13px] hover:bg-accent-soft";
  const act = (f: () => void) => { setOpen(null); f(); view.focus(); };
  return createPortal(
    <div ref={box} role="dialog" aria-label="Suggestion" className="no-print fixed z-30 rounded-xl border border-line bg-surface p-2 text-sm shadow-xl" style={{ left: p.x, top: p.y, width: SIZE.w }} onMouseDown={(e) => e.preventDefault()}>
      <div className="flex items-center gap-1.5 px-1 pb-1.5 font-medium">{s.by || "Someone"}{s.agent && <span className="rounded bg-accent-soft px-1.5 text-xs font-normal text-accent">agent</span>}</div>
      <div className="flex gap-1">
        {cap.edit && <><button type="button" onClick={() => act(() => onSettle(s.id, true))} className={`${btn} text-accent`}>Accept</button><button type="button" onClick={() => act(() => onSettle(s.id, false))} className={`${btn} text-danger`}>Reject</button></>}
        {cap.comment && <button type="button" onClick={() => act(() => onReply(s.id))} className={btn}>Reply</button>}
      </div>
    </div>, document.body);
}
