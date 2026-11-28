"use client";
// Status bar, bottom left: the paper's word count. Click for the parts it is made of; unchecked parts are left out.
// The choice lives in the paper's Y.Doc (Y.Map "settings"), so every collaborator sees the same number.
import { useEffect, useRef, useState } from "react";
import type { Node as PMNode } from "prosemirror-model";
import type * as Y from "yjs";
import { wordItems, totalWords, DEFAULT_OFF, type WordItem } from "@writeditor/rash";

export const SETTINGS = "settings", OFF_KEY = "wordCountOff";

export default function WordCount({ doc, ydoc, canEdit }: { doc: PMNode | undefined; ydoc: Y.Doc | null; canEdit: boolean }) {
  const [off, setOff] = useState<string[]>(DEFAULT_OFF), [items, setItems] = useState<WordItem[]>([]), [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ydoc) return;
    const map = ydoc.getMap<string[]>(SETTINGS), read = () => setOff(map.get(OFF_KEY) ?? DEFAULT_OFF);
    read(); map.observe(read);
    return () => map.unobserve(read);
  }, [ydoc]);
  // Never on every transaction: wait until typing pauses, then walk the document once.
  useEffect(() => {
    if (!doc) return;
    const t = setTimeout(() => setItems(wordItems(doc, new Set(off))), 400);
    return () => clearTimeout(t);
  }, [doc, off]);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", close); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", esc); };
  }, [open]);
  const toggle = (key: string) => ydoc?.getMap<string[]>(SETTINGS).set(OFF_KEY, off.includes(key) ? off.filter((k) => k !== key) : [...off, key]);
  return (
    <div ref={box} className="relative max-sm:hidden">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} title="Words in the paper. Click to choose what is counted" className="rounded-md px-1.5 py-0.5 hover:bg-accent-soft">{totalWords(items).toLocaleString()} words</button>
      {open && (
        <div role="dialog" aria-label="What the word count includes" className="no-print absolute bottom-full left-0 z-30 mb-1 max-h-80 w-72 overflow-auto rounded-md border border-line bg-surface p-2 text-sm text-ink shadow-xl">
          <p className="px-1 pb-1 text-xs text-muted">{canEdit ? "Untick what should not count. Everyone on the paper sees the same number." : "Set by the paper's editors."}</p>
          {items.map((i) => (
            <label key={i.key} className="flex items-center gap-2 rounded px-1 py-1 hover:bg-accent-soft">
              <input type="checkbox" checked={!i.off} disabled={!canEdit} onChange={() => toggle(i.key)} />
              <span className="min-w-0 flex-1 truncate">{i.label}</span><span className="tabular-nums text-xs text-muted">{i.words.toLocaleString()}</span>
            </label>))}
        </div>)}
    </div>
  );
}
