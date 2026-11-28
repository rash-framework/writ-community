"use client";

import { useEffect, useRef, useState } from "react";

export type Cmd = { label: string; group: string; hint?: string; run: () => void };

/** Ctrl/⌘+K: every action in one searchable list, with its shortcut shown so people learn the fast way. */
export default function Palette({ commands, onClose }: { commands: Cmd[]; onClose: () => void }) {
  const [q, setQ] = useState(""), [i, setI] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = commands.filter((c) => words.every((w) => `${c.group} ${c.label}`.toLowerCase().includes(w))).slice(0, 50);
  const at = Math.min(i, hits.length - 1);
  useEffect(() => { list.current?.children[at]?.scrollIntoView({ block: "nearest" }); }, [at]);
  const go = (c?: Cmd) => { if (!c) return; onClose(); c.run(); };
  const key = (e: React.KeyboardEvent) => {
    const act = { ArrowDown: () => setI(at + 1 >= hits.length ? 0 : at + 1), ArrowUp: () => setI(at <= 0 ? hits.length - 1 : at - 1), Enter: () => go(hits[at]), Escape: onClose }[e.key];
    if (act) { e.preventDefault(); act(); }
  };
  return (
    <div className="no-print fixed inset-0 z-50 flex items-start justify-center bg-ink/30 px-4 pt-[14vh]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label="Command palette" className="flex max-h-[60vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-line bg-surface shadow-2xl">
        <input autoFocus value={q} onChange={(e) => { setQ(e.target.value); setI(0); }} onKeyDown={key} placeholder="Type a command: insert, go to section, export…" aria-label="Search commands"
          role="combobox" aria-expanded aria-controls="palette-list" aria-activedescendant={hits[at] ? `pal-${at}` : undefined} className="border-b border-line bg-transparent px-4 py-3 text-sm outline-none" />
        <ul ref={list} id="palette-list" role="listbox" className="min-h-0 overflow-auto p-1">
          {hits.map((c, n) => (
            <li key={`${c.group}${c.label}${n}`} id={`pal-${n}`} role="option" aria-selected={n === at} onMouseMove={() => setI(n)} onClick={() => go(c)}
              className={`flex cursor-pointer items-center gap-2 rounded-md px-3 py-2 text-sm ${n === at ? "bg-accent-soft" : ""}`}>
              <span className="w-20 shrink-0 text-xs text-muted">{c.group}</span>
              <span className="min-w-0 flex-1 truncate">{c.label}</span>
              {c.hint && <kbd className="shrink-0 rounded border border-line px-1.5 py-0.5 font-mono text-[11px] text-muted">{c.hint}</kbd>}
            </li>
          ))}
          {!hits.length && <li className="px-3 py-6 text-center text-sm text-muted">No command matches “{q}”.</li>}
        </ul>
      </div>
    </div>
  );
}

const KEYS: [string, string][] = [
  ["Ctrl K", "Search every action"], ["/", "Insert a section, figure, table… at the cursor"], ["Ctrl B / I / U", "Bold, italic, underline"], ["Ctrl Shift X", "Strikethrough"],
  ["**text** or *text*", "Bold or italic as you type"], ["$x^2$", "Inline LaTeX math"], ["# ␣  ## ␣  ### ␣", "Section, subsection, subsubsection"],
  ["- ␣  or  1. ␣", "Bullet or numbered list"], ["> ␣", "Quote"], ["```", "Code block"], ["Ctrl Z / Ctrl Shift Z", "Undo, redo"], ["Ctrl Alt C", "Cite references"], ["Ctrl Alt R", "Cross-reference a figure, table or section"], ["Ctrl Alt S", "Switch between Editing and Suggesting"], ["Alt ↓ / Alt ↑", "Next, previous suggestion or comment"],
];

export function ShortcutsHelp({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="no-print fixed inset-0 z-50 flex items-start justify-center bg-ink/30 px-4 pt-[14vh]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label="Keyboard shortcuts" className="w-full max-w-md rounded-xl border border-line bg-surface p-4 shadow-2xl">
        <div className="mb-2 flex items-center justify-between"><h2 className="text-sm font-semibold">Keyboard shortcuts</h2>
          <button autoFocus onClick={onClose} aria-label="Close" className="grid size-7 place-items-center rounded text-muted hover:bg-accent-soft">×</button></div>
        <dl className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2 text-sm">
          {KEYS.map(([k, d]) => <div key={k} className="contents"><dt><kbd className="rounded border border-line px-1.5 py-0.5 font-mono text-[11px] text-muted">{k}</kbd></dt><dd>{d}</dd></div>)}
        </dl>
      </div>
    </div>
  );
}
