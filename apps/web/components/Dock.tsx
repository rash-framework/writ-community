"use client";

import { useEffect, useState, type ReactNode } from "react";

export type PanelId = "files" | "outline" | "agent" | "history" | "references" | "details" | "suggestions";
type Side = "left" | "right";
export type Layout = {
  left: PanelId[]; right: PanelId[]; off: PanelId[];
  active: Partial<Record<Side, PanelId>>;
  w: Record<Side, number>; closed: Record<Side, boolean>;
};

export const LABEL: Record<PanelId, string> = {
  files: "Files", outline: "Outline", agent: "Agent", history: "History", references: "References", details: "Details", suggestions: "Comments",
};
const KEY = "writeditor:layout";
const RAIL_R = 64, MIN = 200, MAX = 640;
export const DEFAULT: Layout = {
  left: ["outline", "files", "history"], right: ["suggestions", "agent", "references", "details"], off: [],
  active: { left: "outline", right: "suggestions" }, w: { left: 240, right: 440 }, closed: { left: false, right: true }, // the labelled rails stay visible so panels are found; only Outline opens at first, so the paper keeps the room
};

// Saved layouts may predate a new panel or hold stale ids: keep each known panel exactly once, on the side the user put it.
function sanitize(raw: Layout): Layout {
  const seen = new Set<PanelId>();
  const take = (a: unknown) => (Array.isArray(a) ? a : []).filter((id): id is PanelId => typeof id === "string" && id in LABEL && !seen.has(id as PanelId) && !!seen.add(id as PanelId));
  const left = take(raw.left), right = take(raw.right);
  if (right.includes("history") && right.includes("suggestions")) { right.splice(right.indexOf("history"), 1); left.push("history"); } // Review and Comments on one rail can never be open together: Review goes to the other rail
  for (const id of [...DEFAULT.left, ...DEFAULT.right]) if (!seen.has(id)) { seen.add(id); (DEFAULT.left.includes(id) ? left : right).push(id); } // a panel added since the save
  return { ...DEFAULT, left, right, active: raw.active ?? DEFAULT.active, w: { ...DEFAULT.w, ...raw.w }, closed: { ...DEFAULT.closed, ...raw.closed } };
}

export function useLayout() {
  const [layout, setLayout] = useState<Layout>(DEFAULT);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    try { const s = localStorage.getItem(KEY); if (s) setLayout(sanitize(JSON.parse(s))); else if (!matchMedia("(min-width: 768px)").matches) setLayout((l) => ({ ...l, closed: { left: true, right: true } })); } catch { /* corrupt or private mode: keep default */ }
    setReady(true);
  }, []);
  useEffect(() => { if (ready) try { localStorage.setItem(KEY, JSON.stringify(layout)); } catch { /* private mode */ } }, [layout, ready]);

  // Drop `id` into a side (or hide it with "off"), before another panel or at the end.
  const move = (id: PanelId, to: Side | "off", before?: PanelId) => setLayout((l) => {
    const n = { ...l, left: l.left.filter((x) => x !== id), right: l.right.filter((x) => x !== id), off: l.off.filter((x) => x !== id) };
    n[to].splice(before && n[to].includes(before) ? n[to].indexOf(before) : n[to].length, 0, id);
    if (to !== "off") { n.active = { ...n.active, [to]: id }; n.closed = { ...n.closed, [to]: false }; }
    return n;
  });
  const patch = (p: Partial<Layout>) => setLayout((l) => ({ ...l, ...p }));
  return { layout, move, patch };
}

// Width a rail and its open panel take in the page grid; the editor root turns it into --sb-* so the toolbar and title keep aligning with the paper.
export const dockWidth = (l: Layout, s: Side) => RAIL_R + (l.closed[s] || !l[s].length ? 0 : l.w[s]);

export type RailTab = { id: PanelId; label: string; icon: ReactNode; badge?: number };
type Move = (id: PanelId, to: Side | "off", before?: PanelId) => void;

const useMedia = (q: string) => {
  const [on, setOn] = useState(false);
  useEffect(() => { const m = matchMedia(q), f = () => setOn(m.matches); f(); m.addEventListener("change", f); return () => m.removeEventListener("change", f); }, [q]);
  return on;
};

/** A rail of labelled buttons (always visible) with the open panel beside it; click the active button again to close. Buttons drag between the two rails and reorder (Alt+arrows does the same from the keyboard). */
export function RailDock({ side, layout, patch, move, tabs, render }: {
  side: Side; layout: Layout; patch: ReturnType<typeof useLayout>["patch"]; move: Move; tabs: RailTab[]; render: (p: PanelId) => ReactNode;
}) {
  const left = side === "left", lg = useMedia("(min-width: 1024px)"), md = useMedia("(min-width: 768px)");
  const byId = (ids: PanelId[]) => ids.map((id) => tabs.find((t) => t.id === id)).filter((t): t is RailTab => !!t);
  // Below lg the left rail is hidden: its panels sit at the end of the right rail instead.
  const mine = byId(layout[side]), shown = left || lg ? mine : [...mine, ...byId(layout.left)];
  const active = shown.find((t) => t.id === layout.active[side])?.id ?? shown[0]?.id, open = !layout.closed[side] && !!active;
  const [over, setOver] = useState(false);
  const pick = (id: PanelId) => patch({ active: { ...layout.active, [side]: id }, closed: { ...layout.closed, [side]: open && id === active } });
  const setW = (w: number) => patch({ w: { ...layout.w, [side]: Math.min(MAX, Math.max(MIN, w)) } });
  const resize = (e: React.PointerEvent) => {
    const x0 = e.clientX, w0 = layout.w[side];
    e.currentTarget.setPointerCapture(e.pointerId);
    (e.currentTarget as HTMLElement).onpointermove = (m) => m.buttons && setW(w0 + (left ? m.clientX - x0 : x0 - m.clientX));
  };
  const dropped = (e: React.DragEvent, before?: PanelId) => {
    e.preventDefault(); e.stopPropagation(); setOver(false);
    const id = e.dataTransfer.getData("text/plain") as PanelId;
    if (id in LABEL && id !== before) move(id, side, before);
  };
  const key = (e: React.KeyboardEvent, id: PanelId) => {
    if (!e.altKey) return;
    const ids = mine.map((t) => t.id), i = ids.indexOf(id);
    if (e.key === "ArrowUp" && i > 0) move(id, side, ids[i - 1]);
    else if (e.key === "ArrowDown" && i >= 0) move(id, side, ids[i + 2]);
    else if (e.key === (left ? "ArrowRight" : "ArrowLeft")) move(id, left ? "right" : "left");
    else return;
    e.preventDefault();
  };
  return (
    <aside aria-label={`${side} panels`} className={`no-print relative flex bg-surface ${left ? "hidden border-r border-line lg:flex" : "max-md:flex-col max-md:border-t max-md:border-line md:flex-row md:border-l md:border-line"}`}>
      {open && active && (
        <div role="tabpanel" aria-label={LABEL[active]} style={{ width: md ? layout.w[side] : undefined }} className={`relative flex min-h-[50vh] min-w-0 flex-col md:min-h-0 ${left ? "md:order-2 md:border-l md:border-line" : "md:order-1 md:border-r md:border-line"}`}>
          <div className="flex items-center justify-between border-b border-line px-3 py-2">
            <h2 className="text-sm font-semibold">{LABEL[active]}</h2>
            <button onClick={() => pick(active)} aria-label={`Close ${LABEL[active]}`} title="Close" className="grid size-7 place-items-center rounded text-muted hover:bg-accent-soft">×</button>
          </div>
          <div className="flex min-h-0 flex-1 flex-col overflow-auto">{render(active)}</div>
          <div role="separator" aria-orientation="vertical" aria-label="Resize panel" aria-valuenow={layout.w[side]} aria-valuemin={MIN} aria-valuemax={MAX} tabIndex={0}
            onPointerDown={resize} onKeyDown={(e) => { if (e.key === "ArrowLeft" || e.key === "ArrowRight") setW(layout.w[side] + (e.key === "ArrowRight" === left ? 16 : -16)); }}
            className={`absolute inset-y-0 z-10 hidden w-1.5 cursor-col-resize touch-none hover:bg-accent/30 focus-visible:bg-accent/40 md:block ${left ? "-right-[3px]" : "-left-[3px]"}`} />
        </div>
      )}
      <div role="tablist" aria-orientation="vertical" aria-label={`${side} rail`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => dropped(e)}
        className={`flex shrink-0 max-md:flex-row max-md:justify-around md:w-16 md:flex-col ${left ? "md:order-1" : "md:order-2"} ${over ? "bg-accent-soft/60" : ""}`}>
        {shown.map((t) => (
          <button key={t.id} role="tab" aria-selected={open && t.id === active} onClick={() => pick(t.id)} title={`${t.label}. Drag to reorder or move to the other side (Alt+arrows)`}
            draggable onDragStart={(e) => { e.dataTransfer.setData("text/plain", t.id); e.dataTransfer.effectAllowed = "move"; }} onDragOver={(e) => e.preventDefault()} onDrop={(e) => dropped(e, t.id)} onKeyDown={(e) => key(e, t.id)}
            className={`relative flex flex-col items-center gap-0.5 px-1 py-3 text-[10px] leading-tight max-md:flex-1 md:w-full ${open && t.id === active ? "bg-accent-soft text-accent" : "text-muted hover:bg-accent-soft hover:text-ink"}`}>
            {t.icon}<span>{t.label}</span>
            {!!t.badge && <span className="absolute right-1 top-1 grid min-w-4 place-items-center rounded-full bg-accent px-1 text-[10px] font-semibold text-white">{t.badge}</span>}
          </button>
        ))}
      </div>
    </aside>
  );
}
