"use client";
// Behaviours of the editor page that stand on their own: each takes the few refs it needs and returns what the page shows.
import { useEffect, useState, type RefObject } from "react";
import type { EditorView } from "prosemirror-view";
import { API_URL, versionDoc, summarize, type Summary } from "@/lib/editor";

export const toBytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

/** Zoom of the paper, in percent (50-200). Ctrl/Cmd + and - (0 resets) or Ctrl/Cmd + scroll over `page` zoom the paper instead of the browser. */
export function useZoom(page: RefObject<HTMLElement | null>) {
  const [zoom, setZoom] = useState(100);
  const zoomBy = (d: number) => setZoom((z) => Math.min(200, Math.max(50, z + d)));
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const d = e.key === "+" || e.key === "=" ? 10 : e.key === "-" || e.key === "_" ? -10 : 0;
      if (d) { e.preventDefault(); zoomBy(d); } else if (e.key === "0") { e.preventDefault(); setZoom(100); }
    };
    const wheel = (e: WheelEvent) => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); zoomBy(e.deltaY < 0 ? 5 : -5); } };
    const el = page.current;
    window.addEventListener("keydown", key);
    el?.addEventListener("wheel", wheel, { passive: false });
    return () => { window.removeEventListener("keydown", key); el?.removeEventListener("wheel", wheel); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return { zoom, setZoom, zoomBy };
}

/** Split: the page and the code pane scroll together, by proportion (they have different heights, so line-for-line is not possible). `again` re-attaches when the code pane is replaced. */
export function useSplitScroll(page: RefObject<HTMLElement | null>, split: RefObject<HTMLElement | null>, on: boolean, again: unknown) {
  useEffect(() => {
    const p = page.current, code = on ? split.current?.querySelector<HTMLElement>("textarea, pre[aria-label]") : null;
    if (!p || !code) return;
    let lock: HTMLElement | null = null;
    const link = (from: HTMLElement, to: HTMLElement) => () => {
      if (lock === to) { lock = null; return; } // this scroll is the echo of our own write
      const max = from.scrollHeight - from.clientHeight, room = to.scrollHeight - to.clientHeight;
      if (max <= 0 || room <= 0) return;
      lock = from; to.scrollTop = (from.scrollTop / max) * room;
      requestAnimationFrame(() => { if (lock === from) lock = null; }); // no echo came (the position did not change): do not swallow the next real scroll
    };
    const a = link(p, code), b = link(code, p);
    p.addEventListener("scroll", a, { passive: true }); code.addEventListener("scroll", b, { passive: true });
    return () => { p.removeEventListener("scroll", a); code.removeEventListener("scroll", b); };
  }, [on, again]); // eslint-disable-line react-hooks/exhaustive-deps
}

/**
 * How many changes each History row made (marked passages, as in the review), not how many raw edits it was stored as: a typing burst is hundreds of edits and one change.
 * Counted between the paper just before and just after the row, newest rows first. -1 = the row created the paper. shortcut: the first 20 rows, one request each; a longer history shows its raw count.
 */
export function useChangeCounts(on: boolean, rows: { firstId: number; lastId: number }[], paper: string, access: string, view: RefObject<EditorView | null>) {
  const [counts, setCounts] = useState<Record<number, Summary>>({});
  useEffect(() => {
    if (!on) return;
    let stop = false;
    (async () => {
      for (const c of rows.slice(0, 20)) {
        if (stop) return;
        if (counts[c.lastId] != null) continue;
        try {
          const r = await fetch(`${API_URL}/api/papers/${paper}/diff?from=${c.firstId}&to=${c.lastId}`, { headers: { "X-Writ-Session": access } });
          const v = view.current;
          if (!r.ok || !v || stop) continue;
          const j = await r.json(), sum = summarize(versionDoc(toBytes(j.before)), versionDoc(toBytes(j.after))); // the package's own changes, not everything since
          setCounts((m) => ({ ...m, [c.lastId]: sum }));
        } catch { /* leave the raw count */ }
      }
    })();
    return () => { stop = true; };
  }, [on, rows]); // eslint-disable-line react-hooks/exhaustive-deps
  return counts;
}
