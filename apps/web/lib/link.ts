import { TextSelection, type EditorState } from "prosemirror-state";
import type { Node as PMNode } from "prosemirror-model";
import { HEAD } from "@writeditor/rash";

export const norm = (s: string) => s.replace(/\s+/g, " ").trim();
/** A paragraph, heading, caption or list item, named by its text and how many identical ones come before it. shortcut: the page and the preview find the same block by text; a block changed in the last moment may not match, and then nothing happens. */
export type BlockKey = { text: string; nth: number };

/** Every non-empty text block of the body (not the title block), in reading order. */
export function bodyBlocks(doc: PMNode) {
  const out: { pos: number; text: string }[] = [];
  doc.forEach((child, off, i) => {
    if (i < Object.keys(HEAD).length) return;
    child.nodesBetween(0, child.content.size, (n, p) => { if (n.isTextblock) { const text = norm(n.textContent); if (text) out.push({ pos: off + 1 + p, text }); } });
  });
  return out;
}

/** The block holding the cursor. */
export function blockAt(state: EditorState): BlockKey | null {
  const at = state.selection.$from.depth ? state.selection.$from.before() : -1, all = bodyBlocks(state.doc), i = all.findIndex((b) => b.pos === at);
  return i < 0 ? null : { text: all[i].text, nth: all.slice(0, i).filter((b) => b.text === all[i].text).length };
}

/** Put the cursor in the block `k` names. Returns its position, or null when the page has no such block. */
export function selectBlock(state: EditorState, k: BlockKey) {
  const b = bodyBlocks(state.doc).filter((x) => x.text === k.text)[k.nth];
  return b ? { pos: b.pos, tr: state.tr.setSelection(TextSelection.near(state.doc.resolve(b.pos + 1))) } : null;
}
