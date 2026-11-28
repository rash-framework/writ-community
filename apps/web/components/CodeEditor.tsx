"use client";
// The RASH HTML source as code: syntax colours, line numbers, a RASH linter and a Format button. A transparent textarea sits over a coloured copy of
// its text (same font, same scroll), so editing stays a plain textarea. shortcut: no code folding or autocomplete; upgrade to CodeMirror if that is wanted.
import { useMemo, useRef } from "react";

export type Problem = { line: number; col: number; msg: string; level: "error" | "warn" };

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const TOKEN = /(<!--[\s\S]*?-->|<!DOCTYPE[^>]*>)|(<\/?[\w:-]+)|("[^"]*"|'[^']*')|([\w:-]+(?==))|(\/?>)|(&#?\w+;)/g;
const CLASS = ["", "italic text-muted", "text-accent", "text-[#15803d]", "text-[#b45309]", "text-accent", "text-[#9333ea]"];

/** The source as coloured HTML. Only tag-ish tokens inside <...> are coloured; text between tags stays plain. */
export function highlight(src: string) {
  let out = "", at = 0, inTag = false;
  for (const m of src.matchAll(TOKEN)) {
    const k = m.findIndex((x, i) => i && x !== undefined);
    if ((k === 3 || k === 4) && !inTag) continue; // quotes and attribute names only count inside a tag
    if (k === 2) inTag = true;
    out += esc(src.slice(at, m.index));
    out += `<span class="${CLASS[k]}">${esc(m[0])}</span>`;
    if (k === 5) inTag = false;
    at = m.index + m[0].length;
  }
  return out + esc(src.slice(at));
}

const lineOf = (src: string, i: number) => { let n = 1; for (let k = 0; k < i; k++) if (src.charCodeAt(k) === 10) n++; return n; };

/** What is wrong with a RASH document: broken XML first (the file must be well-formed), then RASH rules on the parsed tree. */
export function lint(src: string): Problem[] {
  if (!src.trim()) return [];
  const xml = new DOMParser().parseFromString(src, "application/xml");
  const bad = xml.querySelector("parsererror");
  if (bad) {
    const m = /error on line (\d+) at column (\d+): ([^\n]*)/i.exec(bad.textContent ?? "");
    return [{ line: m ? +m[1] : 1, col: m ? +m[2] : 1, msg: m ? m[3] : "Not well-formed", level: "error" }];
  }
  const out: Problem[] = [];
  const at = (needle: string, from = 0) => { const i = src.indexOf(needle, from); return i < 0 ? { line: 1, col: 1 } : { line: lineOf(src, i), col: i - src.lastIndexOf("\n", i - 1) }; };
  const ids = new Map<string, number>();
  for (const e of xml.querySelectorAll("[id]")) { const id = e.getAttribute("id")!; ids.set(id, (ids.get(id) ?? 0) + 1); }
  for (const [id, n] of ids) if (n > 1) out.push({ ...at(`id="${id}"`), msg: `Duplicate id "${id}"`, level: "error" });
  for (const a of xml.querySelectorAll("a[href^='#']")) { const id = a.getAttribute("href")!.slice(1); if (id && !ids.has(id)) out.push({ ...at(`href="#${id}"`), msg: `Link to #${id}, which does not exist`, level: "warn" }); }
  for (const s of xml.querySelectorAll("section")) if (s.firstElementChild?.tagName !== "h1") out.push({ ...at("<section", 0), msg: "A section starts with its <h1> heading", level: "warn" });
  for (const i of xml.querySelectorAll("img:not([alt])")) out.push({ ...at(`src="${i.getAttribute("src")}"`), msg: "Image without alt text", level: "warn" });
  return out.sort((a, b) => a.line - b.line);
}

export default function CodeEditor({ value, onChange, onFocus, onBlur, onFormat }: {
  value: string; onChange: (v: string) => void; onFocus: () => void; onBlur: () => void; onFormat: () => void;
}) {
  const ta = useRef<HTMLTextAreaElement>(null), under = useRef<HTMLPreElement>(null), gutter = useRef<HTMLDivElement>(null);
  const html = useMemo(() => highlight(value), [value]);
  const problems = useMemo(() => lint(value), [value]);
  const lines = value.split("\n").length;
  const errors = problems.filter((p) => p.level === "error").length;
  const sync = () => { const t = ta.current!; under.current!.scrollTop = gutter.current!.scrollTop = t.scrollTop; under.current!.scrollLeft = t.scrollLeft; };
  const jump = (p: Problem) => {
    const t = ta.current!, start = value.split("\n").slice(0, p.line - 1).reduce((n, l) => n + l.length + 1, 0);
    t.focus(); t.setSelectionRange(start, start + (value.split("\n")[p.line - 1]?.length ?? 0));
    t.scrollTop = Math.max(0, (p.line - 3) * 18); sync();
  };
  const font = "font-mono text-xs leading-[18px]";
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b border-line px-3 py-1.5 text-xs">
        <span className="font-medium">RASH HTML</span>
        <span className={errors ? "text-danger" : problems.length ? "text-[#b45309]" : "text-[#15803d]"} role="status">
          {errors ? `${errors} error${errors > 1 ? "s" : ""}: not synced to the page until fixed` : problems.length ? `${problems.length} warning${problems.length > 1 ? "s" : ""}` : "Valid RASH"}
        </span>
        <button type="button" onClick={onFormat} title="Rewrite the source the way Writ saves it: indented, one canonical form" className="ml-auto rounded px-2 py-0.5 text-accent hover:bg-accent-soft">Format</button>
      </div>
      <div className="relative flex min-h-0 flex-1 bg-bg">
        <div ref={gutter} aria-hidden className={`${font} w-11 shrink-0 select-none overflow-hidden border-r border-line bg-surface py-3 pr-2 text-right text-muted`}>
          {Array.from({ length: lines }, (_, i) => <div key={i} className={problems.some((p) => p.line === i + 1) ? "font-semibold text-danger" : ""}>{i + 1}</div>)}
        </div>
        <div className="relative min-w-0 flex-1">
          <pre ref={under} aria-hidden className={`${font} pointer-events-none absolute inset-0 m-0 overflow-hidden whitespace-pre p-3`} dangerouslySetInnerHTML={{ __html: html + "\n" }} />
          <textarea ref={ta} value={value} spellCheck={false} aria-label="RASH HTML source" wrap="off"
            onChange={(e) => onChange(e.target.value)} onScroll={sync} onFocus={onFocus} onBlur={onBlur}
            onKeyDown={(e) => { // Tab indents (two spaces, like the formatter) instead of leaving the field; Escape leaves it
              if (e.key !== "Tab" || e.shiftKey) return;
              e.preventDefault();
              const t = e.currentTarget; t.setRangeText("  ", t.selectionStart, t.selectionEnd, "end"); onChange(t.value);
            }}
            className={`${font} absolute inset-0 h-full w-full resize-none overflow-auto whitespace-pre bg-transparent p-3 text-transparent caret-ink outline-none selection:bg-accent/25`} />
        </div>
      </div>
      {problems.length > 0 && (
        <ul aria-label="Problems" className="max-h-28 overflow-auto border-t border-line text-xs">
          {problems.map((p, i) => (
            <li key={i}><button type="button" onClick={() => jump(p)} className="flex w-full gap-2 px-3 py-1 text-left hover:bg-accent-soft">
              <span className={p.level === "error" ? "text-danger" : "text-[#b45309]"}>{p.level === "error" ? "●" : "▲"}</span>
              <span className="text-muted">{p.line}:{p.col}</span><span className="min-w-0 flex-1 truncate">{p.msg}</span>
            </button></li>
          ))}
        </ul>
      )}
    </div>
  );
}
