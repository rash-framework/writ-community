"use client";
import { useState } from "react";

export type Person = { name: string; agent?: boolean; disabled?: boolean; hint?: string };

/** Splits text into plain and @mention parts for the names we know (longest first, so "Ana Maria" wins over "Ana"). */
export function withMentions(text: string, people: Person[]) {
  const names = people.filter((p) => !p.disabled).map((p) => p.name).sort((a, b) => b.length - a.length);
  if (!names.length) return text;
  const re = new RegExp(`(@(?:${names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")}))`, "g");
  return text.split(re).map((s, i) => (i % 2 ? <span key={i} className="rounded-sm bg-accent-soft px-0.5 font-medium text-accent">{s}</span> : s));
}

/** A text field where typing @ offers collaborators, and the connected agent (greyed out when there is none). */
export default function MentionInput({ value, onChange, people, textarea, ...rest }: { value: string; onChange: (v: string) => void; people: Person[]; textarea?: boolean } & Omit<React.InputHTMLAttributes<HTMLInputElement> & React.TextareaHTMLAttributes<HTMLTextAreaElement>, "value" | "onChange">) {
  const [caret, setCaret] = useState(0), [sel, setSel] = useState(0), [closed, setClosed] = useState(false);
  const m = /(^|\s)@([^\s@]*)$/.exec(value.slice(0, caret));
  const found = m ? people.filter((p) => p.name.toLowerCase().includes(m[2].toLowerCase())) : [];
  const open = !!m && !closed && found.length > 0;
  const pick = (p: Person) => {
    if (!m || p.disabled) return;
    const at = caret - m[2].length - 1;
    onChange(`${value.slice(0, at)}@${p.name} ${value.slice(caret)}`);
    setClosed(true);
  };
  const props = {
    ...rest, value,
    onChange: (e: React.ChangeEvent<HTMLInputElement & HTMLTextAreaElement>) => { onChange(e.target.value); setCaret(e.target.selectionStart ?? 0); setClosed(false); setSel(0); },
    onSelect: (e: React.SyntheticEvent<HTMLInputElement & HTMLTextAreaElement>) => setCaret(e.currentTarget.selectionStart ?? 0),
    onKeyDown: (e: React.KeyboardEvent<HTMLInputElement & HTMLTextAreaElement>) => {
      if (open) {
        if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setSel((s) => (s + (e.key === "ArrowDown" ? 1 : found.length - 1)) % found.length); return; }
        if (e.key === "Enter" || e.key === "Tab") { if (!found[sel]?.disabled) { e.preventDefault(); e.stopPropagation(); pick(found[sel]); } return; }
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setClosed(true); return; }
      }
      rest.onKeyDown?.(e);
    },
  };
  return (
    <div className="relative min-w-0 flex-1">
      {textarea ? <textarea {...props} /> : <input {...props} />}
      {open && <ul role="listbox" aria-label="Mention" className="absolute left-0 top-full z-30 mt-1 max-h-40 w-full min-w-40 overflow-auto rounded-md border border-line bg-surface p-1 text-sm shadow-lg">
        {found.map((p, i) => (
          <li key={p.name} role="option" aria-selected={i === sel} aria-disabled={p.disabled}
            onMouseDown={(e) => { e.preventDefault(); pick(p); }}
            className={`flex items-center justify-between gap-2 px-2 py-1 ${p.disabled ? "cursor-not-allowed text-muted opacity-60" : "cursor-pointer"} ${i === sel && !p.disabled ? "bg-accent-soft text-accent" : ""}`}>
            <span className="truncate">@{p.name}</span>{(p.hint || p.agent) && <span className="shrink-0 text-xs text-muted">{p.hint ?? "agent"}</span>}
          </li>
        ))}
      </ul>}
    </div>
  );
}
