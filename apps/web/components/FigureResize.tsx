"use client";
// Drag handles on the corners and sides of the selected image. The image stays centered: it grows and shrinks around its middle.
import { useState, type RefObject } from "react";
import type { EditorView } from "prosemirror-view";
import type { Node as PMNode } from "prosemirror-model";

export default function FigureResize({ view, figPos, figNode, anchor }: { view: EditorView; figPos: number; figNode: PMNode; anchor: RefObject<HTMLElement | null> }) {
  const [, tick] = useState(0);
  if (figNode.firstChild?.type.name !== "image") return null;
  const img = (view.nodeDOM(figPos) as HTMLElement | null)?.querySelector?.("img"), parent = anchor.current?.offsetParent;
  if (!img || !parent) return null;
  const r = img.getBoundingClientRect(), box = parent.getBoundingClientRect();
  const at = { top: r.top - box.top, left: r.left - box.left, width: r.width, height: r.height };
  // Dragging a handle resizes around the image's center, so the edge moves half of what the width changes.
  const start = (e: React.PointerEvent, side: -1 | 1) => {
    e.preventDefault();
    const el = e.currentTarget as HTMLElement, attrPos = figPos + 1, text = (img.closest("figure")!.parentElement as HTMLElement).getBoundingClientRect().width;
    const x0 = e.clientX, w0 = img.getBoundingClientRect().width, was = view.state.doc.nodeAt(attrPos)?.attrs.width ?? null;
    let now = was;
    el.setPointerCapture(e.pointerId);
    // While dragging only the picture on screen changes; the paper (and everyone else, and the history) gets one edit on release.
    el.onpointermove = (m) => {
      const pct = Math.min(100, Math.max(20, Math.round(((w0 + 2 * side * (m.clientX - x0)) / text) * 20) * 5)); // snaps to 5%
      now = pct >= 100 ? null : String(pct);
      img.style.width = now ? `${now}%` : "";
      tick((t) => t + 1); // the handles follow the picture
    };
    el.onpointerup = () => {
      el.onpointermove = el.onpointerup = null;
      if (now !== was) view.dispatch(view.state.tr.setNodeAttribute(attrPos, "width", now));
    };
  };
  return (
    <div aria-hidden style={at} className="no-print pointer-events-none absolute z-20 border border-accent">
      {([[-1, "left-0 top-0 -translate-x-1/2 -translate-y-1/2 cursor-nwse-resize"], [1, "right-0 top-0 translate-x-1/2 -translate-y-1/2 cursor-nesw-resize"], [-1, "left-0 bottom-0 -translate-x-1/2 translate-y-1/2 cursor-nesw-resize"], [1, "right-0 bottom-0 translate-x-1/2 translate-y-1/2 cursor-nwse-resize"], [-1, "left-0 top-1/2 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize"], [1, "right-0 top-1/2 translate-x-1/2 -translate-y-1/2 cursor-ew-resize"]] as [-1 | 1, string][]).map(([side, cls], i) => (
                  <span key={i} title="Drag to resize" onPointerDown={(e) => start(e, side)} className={`pointer-events-auto absolute size-2.5 touch-none border border-accent bg-surface ${cls}`} />
                ))}
    </div>
  );
}
