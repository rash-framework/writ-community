// Text helpers for the LaTeX reader: groups, arguments, commands, environments, tables, comments.

export const E = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
export const plain = (h: string) => h.replace(/<[^>]*>/g, "").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).trim();
export const idOf = (l: string) => { const s = l.trim().replace(/[^\w.-]+/g, "_"); return /^[A-Za-z]/.test(s) ? s : "x" + s; };

/** Index just past the group opened at s[i] (a "{" or "["), honouring nesting and backslash escapes. */
export const close = (s: string, i: number, o = "{", c = "}") => { for (let d = 0; i < s.length; i++) { if (s[i] === "\\") i++; else if (s[i] === o) d++; else if (s[i] === c && --d === 0) return i + 1; } return s.length; };
export const skip = (s: string, i: number) => { while (/\s/.test(s[i] ?? "")) i++; return i; };
/** [text, next] of a "{...}" at i (after spaces); text is undefined when there is none. */
export const brace = (s: string, i: number): [string | undefined, number] => { i = skip(s, i); if (s[i] !== "{") return [undefined, i]; const j = close(s, i); return [s.slice(i + 1, j - 1), j]; };
export const optArg = (s: string, i: number): [string | undefined, number] => { const j = skip(s, i); if (s[j] !== "[") return [undefined, i]; const k = close(s, j, "[", "]"); return [s.slice(j + 1, k - 1), k]; };
/** Every \name[opt]{arg} in s. */
export function cmds(s: string, name: string) {
  const out: { opt?: string; arg: string; star: boolean }[] = [];
  for (const m of s.matchAll(new RegExp(`\\\\${name}(\\*?)(?![a-zA-Z])`, "g"))) {
    const [opt, j] = optArg(s, m.index + m[0].length), [arg] = brace(s, j);
    if (arg !== undefined) out.push({ opt, arg, star: !!m[1] });
  }
  return out;
}
/** Where \begin{name} (just before `from`) is closed: [end of body, after \end{name}]. */
export function endOf(s: string, name: string, from: number): [number, number] {
  const re = new RegExp(`\\\\(begin|end)\\{${name.replace(/\*/g, "\\*")}\\}`, "g");
  re.lastIndex = from;
  for (let d = 1, m; (m = re.exec(s)); ) if ((d += m[1] === "begin" ? 1 : -1) === 0) return [m.index, re.lastIndex];
  return [s.length, s.length];
}
/** Split at top level: cells on "&", or rows on "\\" (dropping an "[3pt]" after it). */
export function split(s: string, rows: boolean) {
  const out: string[] = []; let d = 0, from = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "\\") { if (rows && s[i + 1] === "\\" && !d) { out.push(s.slice(from, i)); i += 2; i = optArg(s, i)[1] - 1; from = i + 1; } else i++; }
    else if (c === "{") d++; else if (c === "}") d--;
    else if (!rows && c === "&" && !d) { out.push(s.slice(from, i)); from = i + 1; }
  }
  return [...out, s.slice(from)];
}

/** Remove comments, hide verbatim text (its % and \ are literal) behind placeholders: \u0001N\u0001 for a block, \u0000N\u0000 inline. */
export function strip(src: string, keep: string[]) {
  src = src.replace(/\r\n?/g, "\n").replace(/\\begin\{(verbatim\*?|lstlisting|minted)\}(?:\[[^\]]*\])?(?:\{\w+\})?([^]*?)\\end\{\1\}|\\verb\*?([^a-zA-Z\s*])(.*?)\3/g, (_, env, code, _d, inline) => {
    keep.push(env ? code.replace(/^\n/, "").replace(/\n$/, "") : inline);
    const q = env ? "\u0001" : "\u0000";
    return q + (keep.length - 1) + q;
  });
  return src.replace(/(^|[^\\])((?:\\\\)*)%[^\n]*/g, "$1$2");
}
