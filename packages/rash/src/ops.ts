// The ways a paper's content can change, as pure functions (document in, document out). No storage, no HTTP.
// Shared by the server (REST/MCP) and the web editor, so a change means the same thing everywhere.
import { Fragment, Mark, Slice, type Node as PMNode } from "prosemirror-model";
import { schema, parseRASH, parseFragment, findSection } from "./index.ts";
import { HttpError } from "./errors.ts";

export const ops = {
  setPaper: (html: string) => () => parseRASH(html),
  replaceSection: (key: string, html: string) => (doc: PMNode) => {
    const hit = findSection(doc, key);
    if (!hit) throw new HttpError(404, `No section "${key}"`);
    return doc.replace(hit.pos, hit.pos + hit.node.nodeSize, new Slice(parseFragment(html), 0, 0));
  },
  /** Replace one exact piece of text inside a section, keeping its formatting and everything around it. Must match exactly once. */
  editText: (key: string, find: string, replacement: string) => (doc: PMNode) => {
    const hit = findSection(doc, key);
    if (!hit) throw new HttpError(404, `No section "${key}"`);
    if (!find) throw new HttpError(400, "`find` is empty");
    const found: number[] = [];
    hit.node.descendants((n, p) => {
      if (!n.inlineContent) return;
      const text = n.textBetween(0, n.content.size, "", "\ufffc"); // one char per inline leaf, so indexes are offsets
      for (let i = text.indexOf(find); i >= 0; i = text.indexOf(find, i + 1)) found.push(hit.pos + 2 + p + i); // section start + 1, textblock start + 1
      return false;
    });
    if (found.length !== 1) throw new HttpError(found.length ? 409 : 404, found.length ? `"${find.slice(0, 40)}" occurs ${found.length} times in "${key}"; include more surrounding text` : `"${find.slice(0, 40)}" not found in "${key}"`);
    const from = found[0], to = from + find.length, $from = doc.resolve(from);
    let mixed = false; // one replacement can carry only one set of formatting
    doc.nodesBetween(from, to, (n) => { if (n.isText && !Mark.sameSet(n.marks, $from.nodeAfter!.marks)) mixed = true; });
    if (mixed) throw new HttpError(409, `"${find.slice(0, 40)}" spans text with different formatting (bold, links...); use replace_section for this change`);
    const marks = ($from.nodeAfter?.marks ?? []).filter((m) => $from.parent.type.allowsMarkType(m.type)); // the replaced text keeps its formatting
    return doc.replace(from, to, replacement ? new Slice(Fragment.from(schema.text(replacement, marks)), 0, 0) : Slice.empty);
  },
  insertSection: (html: string, after?: string) => (doc: PMNode) => {
    let pos = doc.content.size;
    if (after) {
      const hit = findSection(doc, after);
      if (!hit) throw new HttpError(404, `No section "${after}"`);
      pos = hit.pos + hit.node.nodeSize;
    }
    return doc.replace(pos, pos, new Slice(parseFragment(html), 0, 0));
  },
};
