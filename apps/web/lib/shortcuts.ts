// Markdown-like typing shortcuts. "#", "##", "###" make RASH sections: depth comes from nesting, so a heading
// shortcut restructures the tree instead of retagging a block.
import { InputRule, inputRules, wrappingInputRule, textblockTypeInputRule } from "prosemirror-inputrules";
import { TextSelection, type EditorState } from "prosemirror-state";
import type { MarkType, Node as PMNode } from "prosemirror-model";
import { schema as S } from "@writeditor/rash";

/**
 * Turn the paragraph at `start` (which begins with `prefix` chars of "#") into the heading of a new section at
 * `level` (1 = top). Everything after it, up to the end of the section it closes, moves into the new section.
 */
export function makeSection(state: EditorState, start: number, prefix: number, level: number, tr = state.tr) {
  const $p = tr.doc.resolve(start), k = $p.depth - 1; // k = number of enclosing sections
  if ($p.parent.type !== S.nodes.paragraph || $p.node(k).type !== S.nodes.section) return null;
  if (/^doc-(abstract|bibliography|endnotes)$/.test($p.node(1).attrs.role)) return null; // sections don't nest into those
  const m = Math.min(level, k + 1); // can nest at most one level deeper than where we are
  const tail: PMNode[] = [];
  $p.node(k).forEach((c, _, i) => { if (i > $p.index(k)) tail.push(c); });
  for (let d = k - 1; d >= m; d--) $p.node(d).forEach((c, _, i) => { if (i > $p.index(d)) tail.push(c); });
  const sec = S.nodes.section.create({ id: `s-${Math.random().toString(36).slice(2, 8)}` },
    [S.nodes.heading.create(null, $p.parent.content.cut(prefix)), ...tail]);
  const delEnd = $p.end(Math.min(m, k)), insAt = m <= k ? $p.after(m) : delEnd;
  const steps = tr.steps.length; // the caller's tr may already hold steps
  tr.delete($p.before(), delEnd);
  const at = tr.mapping.slice(steps).map(insAt);
  tr.insert(at, sec);
  return tr.setSelection(TextSelection.create(tr.doc, at + 2)).scrollIntoView();
}

const markRule = (re: RegExp, type: MarkType) => new InputRule(re, (state, match, start, end) => {
  const [whole, inner] = match;
  const from = start + whole.indexOf(inner); // re is anchored on the opening delimiter
  return state.tr.delete(from + inner.length, end).delete(start, from).addMark(start, start + inner.length, type.create()).removeStoredMark(type);
});

export const shortcuts = inputRules({ rules: [
  new InputRule(/^(#{1,3})\s$/, (state, match, start) => makeSection(state, start, match[1].length, match[1].length)),
  wrappingInputRule(/^\s*([-*])\s$/, S.nodes.bullet_list),
  wrappingInputRule(/^(\d+)\.\s$/, S.nodes.ordered_list),
  wrappingInputRule(/^>\s$/, S.nodes.blockquote),
  textblockTypeInputRule(/^```$/, S.nodes.code_block),
  markRule(/\*\*([^*]+)\*\*$/, S.marks.strong),
  markRule(/(?<![*\w])[*_]([^*_]+)[*_]$/, S.marks.em),
  markRule(/`([^`]+)`$/, S.marks.code),
  markRule(/\$([^$]+)\$$/, S.marks.math),
] });
