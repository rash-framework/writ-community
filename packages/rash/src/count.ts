// Word and character counts, one tokenizer for the selection count (right click) and the paper word count (status bar).
import type { Node as PMNode } from "prosemirror-model";
import { HEAD } from "./head.ts";

// Unicode-aware: Intl.Segmenter finds word boundaries in scripts that do not use spaces (Chinese, Japanese, Thai).
const words = new Intl.Segmenter(undefined, { granularity: "word" });
/** Words, and characters with and without whitespace, of a plain text. */
export function count(text: string) {
  let w = 0;
  for (const s of words.segment(text.replace(/(?<=[\p{L}\p{N}])[-\u2010\u2011](?=[\p{L}\p{N}])/gu, ""))) if (s.isWordLike) w++; // state-of-the-art is one word, as in a word processor
  const chars = [...text.replace(/\n/g, " ")].length;
  return { words: w, chars, charsNoSpace: [...text.replace(/\s/g, "")].length };
}

/** The text of a node or range as a reader sees it: pending insertions included, pending deletions left out. Blocks are joined by a newline. */
export function visibleText(n: PMNode): string {
  if (n.isText) return n.marks.some((m) => m.type.name === "suggest_del") ? "" : n.text!;
  if (n.isLeaf) return "";
  if (n.isTextblock) { let t = ""; n.forEach((c) => { t += visibleText(c); }); return t; }
  const parts: string[] = []; n.forEach((c) => { const t = visibleText(c); if (t) parts.push(t); });
  return parts.join("\n");
}

export type WordItem = { key: string; label: string; words: number; off: boolean };
const FIXED: [string, string][] = [["title", "Title"], ["abstract", "Abstract"], ["keywords", "Keywords"], ["references", "References"], ["footnotes", "Footnotes"], ["appendices", "Appendices"], ["captions", "Figure and table captions"], ["tables", "Table content"]];
/** What the count excludes until the author says otherwise. */
export const DEFAULT_OFF = ["title", "abstract", "references"];
const ROLE: Record<string, string> = { "doc-abstract": "abstract", "doc-bibliography": "references", "doc-endnotes": "footnotes", "doc-appendix": "appendices" };

/**
 * The paper's words, split into the chunks an author may leave out: header parts, the special sections, captions, table content, and each other section
 * (its own text, not its subsections'). `off` is the set of keys excluded; a section's key is its id, or "h:" + its heading when it has none.
 */
export function wordItems(doc: PMNode, off: ReadonlySet<string> = new Set(DEFAULT_OFF)): WordItem[] {
  const sums = new Map<string, number>(), labels = new Map<string, string>();
  const add = (key: string, label: string, n: PMNode) => { sums.set(key, (sums.get(key) ?? 0) + (n.isTextblock ? count(visibleText(n)).words : 0)); if (!labels.has(key)) labels.set(key, label); };
  add("title", "Title", doc.child(HEAD.title)); add("title", "", doc.child(HEAD.subtitle)); add("keywords", "Keywords", doc.child(HEAD.keywords));
  const SPECIAL = new Set(Object.values(ROLE));
  const visit = (c: PMNode, key: string, label: string) => {
    const t = c.type.name;
    if (t === "section") { const r = ROLE[c.attrs.role]; c.forEach((k) => visit(k, r ?? (SPECIAL.has(key) ? key : `sec:${c.attrs.id || "h:" + c.firstChild!.textContent}`), r ? FIXED.find(([x]) => x === r)![1] : c.firstChild!.textContent || "Untitled")); }
    else if (t === "figure") c.forEach((p) => { if (p.type.name === "figcaption") add("captions", "", p); else if (p.type.name === "table") p.descendants((x) => { if (x.isTextblock) { add("tables", "", x); return false; } }); });
    else if (t === "display_math" || t === "code_block" || t === "image" || t === "horizontal_rule") return;
    else if (c.isTextblock) add(key, label, c);
    else c.forEach((k) => visit(k, key, label));
  };
  doc.forEach((c, _, i) => { if (i >= HEAD.meta + 1) visit(c, "", ""); });
  for (const [k, l] of FIXED) { if (!labels.has(k)) labels.set(k, l); if (!sums.has(k)) sums.set(k, 0); }
  const order = [...FIXED.map(([k]) => k), ...[...sums.keys()].filter((k) => k.startsWith("sec:"))];
  return order.map((key) => ({ key, label: FIXED.find(([k]) => k === key)?.[1] ?? labels.get(key) ?? key, words: sums.get(key) ?? 0, off: off.has(key) }));
}
/** The paper's word count: the items that are not excluded. */
export const totalWords = (items: WordItem[]) => items.reduce((t, i) => t + (i.off ? 0 : i.words), 0);
