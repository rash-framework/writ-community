// RASH (Research Articles in Simplified HTML) <-> ProseMirror. Shared by the web editor and the server.
// The parts: dom (which DOM to use), schema, head (header, head metadata, byline), parse, sanitize, serialize, suggest (track changes), annotations (comments and the head JSON-LD), count.
import type { Node as PMNode } from "prosemirror-model";
export { setDOM } from "./dom.ts";
export * from "./schema.ts";
export * from "./head.ts";
export * from "./parse.ts";
export * from "./sanitize.ts";
export * from "./serialize.ts";
export * from "./suggest.ts";
export * from "./annotations.ts";
export { anonymize } from "./anon.ts";

import { HEAD } from "./head.ts";

export const FIELD = "prosemirror"; // the Yjs fragment holding a paper; server and editor must agree
export const PAPER_ID = "[\\w-]{1,64}"; // regex source for a paper id, in URLs and routes
import { HttpError } from "./errors.ts";
export { HttpError };
export { ops } from "./ops.ts";
export { count, visibleText, wordItems, totalWords, DEFAULT_OFF, type WordItem } from "./count.ts";
export const BLANK_BODY = "<section><h1></h1><p></p></section>";

// ---------- semantic index (what search and agents consume) ----------
export type OutlineItem = { kind: string; depth: number; pos: number; text: string; id: string | null; n?: number };

export function outline(doc: PMNode): OutlineItem[] {
  const items: OutlineItem[] = [];
  const count = { figure: 0, table: 0, listing: 0 };
  doc.descendants((node, pos) => {
    if (node.type.name === "section") {
      // sections only nest in doc/sections, so resolved depth = number of section ancestors
      items.push({ kind: node.attrs.role || "section", depth: doc.resolve(pos).depth, pos, text: node.firstChild!.textContent || "Untitled", id: node.attrs.id });
    } else if (node.type.name === "figure") {
      const kind = ({ table: "table", code_block: "listing" } as Record<string, "table" | "listing">)[node.firstChild!.type.name] ?? "figure";
      items.push({ kind, n: ++count[kind], depth: 0, pos, text: node.lastChild!.textContent, id: node.attrs.id });
    }
  });
  return items;
}

/** Find a section by id, or by heading text (case-insensitive) when it has no id. */
export function findSection(doc: PMNode, key: string): { node: PMNode; pos: number } | null {
  let hit: { node: PMNode; pos: number } | null = null;
  doc.descendants((node, pos) => {
    if (hit) return false;
    if (node.type.name === "section" && (node.attrs.id === key || node.firstChild!.textContent.toLowerCase() === key.toLowerCase())) hit = { node, pos };
  });
  return hit;
}

/** What breaks a paper as RASH: ids used twice, and links to ids that don't exist. Agents may not introduce new ones. */
export function rashProblems(doc: PMNode): string[] {
  const ids = new Set<string>(), refs = new Set<string>(), out: string[] = [];
  doc.descendants((n) => {
    const id = n.attrs.id as string | null | undefined;
    if (id) { if (ids.has(id)) out.push(`duplicate id "${id}"`); ids.add(id); }
    for (const m of n.marks) {
      const href = m.type.name === "link" ? String(m.attrs.href) : "";
      if (href.length > 1 && href.startsWith("#")) refs.add(href.slice(1));
    }
  });
  for (const r of refs) if (!ids.has(r)) out.push(`link to missing id "#${r}"`);
  return out;
}
