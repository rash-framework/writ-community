"use client";
// One searchable list for Cite (pick several references) and Cross-reference (pick one figure, table or section). Opened from the toolbar, the "/" menu, Ctrl+K or Ctrl+Alt+C / Ctrl+Alt+R.
import { useEffect, useRef, useState } from "react";

export type PickItem = { key: string; label: string; text: string };

export default function RefPicker({ title, items, multi, onPick, onClose }: { title: string; items: PickItem[]; multi: boolean; onPick: (keys: string[]) => void; onClose: () => void }) {
  const [q, setQ] = useState(""), [i, setI] = useState(0), [sel, setSel] = useState<string[]>([]);
  const list = useRef<HTMLUListElement>(null);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = items.filter((it) => words.every((w) => `${it.label} ${it.text}`.toLowerCase().includes(w)));
  const at = Math.min(i, hits.length - 1);
  useEffect(() => { list.current?.children[at]?.scrollIntoView({ block: "nearest" }); }, [at]);
  const toggle = (k: string) => setSel((s) => (s.includes(k) ? s.filter((x) => x !== k) : [...s, k]));
  const done = () => { const keys = sel.length ? items.filter((it) => sel.includes(it.key)).map((it) => it.key) : hits[at] ? [hits[at].key] : []; if (keys.length) { onClose(); onPick(keys); } };
  const key = (e: React.KeyboardEvent) => {
    const act = { ArrowDown: () => setI(at + 1 >= hits.length ? 0 : at + 1), ArrowUp: () => setI(at <= 0 ? hits.length - 1 : at - 1), Escape: onClose,
      Enter: () => (multi && e.shiftKey && hits[at] ? toggle(hits[at].key) : done()) }[e.key];
    if (act) { e.preventDefault(); act(); }
  };
  return (
    <div className="no-print fixed inset-0 z-50 flex items-start justify-center bg-ink/30 px-4 pt-[14vh]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={title} className="flex max-h-[60vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-line bg-surface shadow-2xl">
        <input autoFocus value={q} onChange={(e) => { setQ(e.target.value); setI(0); }} onKeyDown={key} placeholder={`${title}: type to search`} aria-label={`Search: ${title}`}
          role="combobox" aria-expanded aria-controls="refpick-list" aria-activedescendant={hits[at] ? `rp-${at}` : undefined} className="border-b border-line bg-transparent px-4 py-3 text-sm outline-none" />
        <ul ref={list} id="refpick-list" role="listbox" aria-multiselectable={multi} className="min-h-0 overflow-auto p-1">
          {hits.map((it, n) => (
            <li key={it.key} id={`rp-${n}`} role="option" aria-selected={sel.includes(it.key)} onMouseMove={() => setI(n)} onClick={() => (multi ? toggle(it.key) : (onClose(), onPick([it.key])))}
              className={`flex cursor-pointer items-start gap-2 rounded-md px-3 py-2 text-sm ${n === at ? "bg-accent-soft" : ""}`}>
              {multi && <input type="checkbox" tabIndex={-1} readOnly checked={sel.includes(it.key)} className="mt-1 shrink-0" />}
              <span className="w-20 shrink-0 font-medium">{it.label}</span>
              <span className="min-w-0 flex-1 break-words text-muted [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:2] overflow-hidden">{it.text}</span>
            </li>
          ))}
          {!hits.length && <li className="px-3 py-6 text-center text-sm text-muted">{items.length ? `Nothing matches “${q}”.` : "Nothing to point to yet."}</li>}
        </ul>
        {multi && <div className="flex items-center justify-between border-t border-line px-3 py-2 text-xs text-muted">
          <span>Click or Shift+Enter to select several. Enter inserts.</span>
          <button type="button" onClick={done} disabled={!hits.length && !sel.length} className="rounded-md bg-accent px-2.5 py-1 font-medium text-white disabled:opacity-40">Insert{sel.length ? ` (${sel.length})` : ""}</button>
        </div>}
      </div>
    </div>
  );
}
