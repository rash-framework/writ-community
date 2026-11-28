"use client";
// The Comments panel's card list. In the Document view the cards sit beside their text (Google Docs style): each at the height of its anchor, the rail moving with the page.
// Elsewhere (Split view, a narrow panel) it is the plain stacked list. Children are <li data-card="id"> in any order.
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { EditorView } from "prosemirror-view";
import { rangeOf } from "@/lib/comments";
import { layout } from "@/lib/margin";

export const DRAFT = "__draft", GAP = 8, MIN_W = 200;

/** Scroll the page so `pos` is in the middle of the view (left alone when it is already in the middle 60%). The rail follows the page. */
export function centerOn(view: EditorView, scroller: HTMLElement | null, pos: number) {
  if (!scroller) return;
  try {
    const y = view.coordsAtPos(pos).top, r = scroller.getBoundingClientRect();
    if (y < r.top + r.height * 0.2 || y > r.top + r.height * 0.8) scroller.scrollTop += y - (r.top + r.height / 2);
  } catch { /* position not rendered */ }
}

export default function MarginCards({ view, scroller, enabled, active, draftFrom, children }: { view: EditorView | null; scroller: HTMLElement | null; enabled: boolean; active: string | null; draftFrom: number | null; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null), ul = useRef<HTMLUListElement>(null), raf = useRef(0), seen = useRef(new WeakSet<Element>()), liRo = useRef<ResizeObserver>(null);
  const [wide, setWide] = useState(false);
  const rail = enabled && wide && !!scroller && !!view;
  const now = useRef({ view, scroller, rail, active, draftFrom }); now.current = { view, scroller, rail, active, draftFrom };
  const pass = useRef<() => void>(() => {});
  const schedule = () => { if (!raf.current) raf.current = requestAnimationFrame(() => { raf.current = 0; pass.current(); }); };

  pass.current = () => {
    const { view: v, scroller: sc, rail: on, active: act, draftFrom: df } = now.current, list = ul.current, b = box.current;
    if (!list || !b) return;
    const lis = [...list.children] as HTMLElement[];
    if (!on || !v || !sc) { list.style.transform = ""; for (const li of lis) if (li.style.position) li.style.position = li.style.top = li.style.left = li.style.right = ""; return; }
    // Reads first, then writes: one reflow for all cards. Tops are in rail coordinates (the rail is translated by the page's scrollTop).
    const boxTop = b.getBoundingClientRect().top, st = sc.scrollTop;
    let last = 0;
    const items = lis.map((li) => {
      const id = li.dataset.card ?? "", pos = id === DRAFT ? df : rangeOf(v.state.doc, id)?.from;
      let y = last;
      if (pos != null) try { y = v.coordsAtPos(pos).top - boxTop + st; } catch { /* not rendered */ }
      last = y;
      if (!seen.current.has(li)) { seen.current.add(li); liRo.current?.observe(li); }
      return { li, id, anchorTop: y, height: li.offsetHeight };
    }).sort((x, y) => x.anchorTop - y.anchorTop);
    const tops = layout(items, act, GAP);
    items.forEach(({ li }, i) => { li.style.position = "absolute"; li.style.left = li.style.right = "0"; li.style.top = `${tops[i]}px`; });
    list.style.transform = `translateY(${-st}px)`;
  };

  useEffect(schedule); // every render: cards came, went or changed
  useEffect(() => {
    const b = box.current;
    if (!b) return;
    const ro = new ResizeObserver(() => { setWide(b.clientWidth >= MIN_W); schedule(); });
    ro.observe(b);
    liRo.current = new ResizeObserver(schedule); // a card grew (reply box, long text)
    const sheet = view?.dom, onScroll = () => { if (rail && ul.current && scroller) ul.current.style.transform = `translateY(${-scroller.scrollTop}px)`; };
    if (sheet) ro.observe(sheet); // pagination, zoom and fonts all move the text
    scroller?.addEventListener("scroll", onScroll, { passive: true }); // translate only: no measuring while scrolling
    addEventListener("resize", schedule);
    document.fonts?.ready.then(schedule);
    return () => { ro.disconnect(); liRo.current?.disconnect(); seen.current = new WeakSet(); scroller?.removeEventListener("scroll", onScroll); removeEventListener("resize", schedule); cancelAnimationFrame(raf.current); raf.current = 0; };
  }, [view, scroller, rail]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { // the active card moved out of sight (stacking pushed it): scroll the page just enough
    if (!rail || !active) return;
    const id = requestAnimationFrame(() => requestAnimationFrame(() => {
      const li = ul.current && [...ul.current.children].find((c) => (c as HTMLElement).dataset.card === active), b = box.current;
      if (!li || !b || !scroller) return;
      const r = li.getBoundingClientRect(), br = b.getBoundingClientRect();
      if (r.top < br.top) scroller.scrollTop += r.top - br.top - 16; else if (r.bottom > br.bottom) scroller.scrollTop += r.bottom - br.bottom + 16;
    }));
    return () => cancelAnimationFrame(id);
  }, [active, rail, scroller]);

  return (
    <div ref={box} data-rail={rail ? "" : undefined} className={rail ? "no-print relative min-h-0 flex-1 overflow-hidden" : ""}
      onWheel={(e) => { if (rail && scroller) scroller.scrollTop += e.deltaY; }} onScroll={(e) => { e.currentTarget.scrollTop = 0; }}>
      <ul ref={ul} className="relative flex flex-col gap-2 will-change-transform">{children}</ul>
    </div>
  );
}
