// What a style's PDF markup does to the text (MARKUP in @rash-framework/styles), done on the editing page: real small capitals in the title and the abstract heading,
// links boxed by kind (citation, reference, address) and formulas typeset by KaTeX. All decorations: the document, its history and every export are untouched.
// Off until Workspace turns it on for a style that has PDF markup (setPrinted); the style's own CSS draws the classes (.p-sc, .p-cite, .p-ref, .p-url, .display_formula).
import katex from "katex";
import { Plugin, PluginKey, TextSelection, type Transaction } from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";
import type { Node as PMNode } from "prosemirror-model";
import { schema as S, HEAD, headPos } from "@writeditor/rash";

const key = new PluginKey<boolean>("printed");
export const setPrinted = (tr: Transaction, on: boolean) => tr.setMeta(key, on);

const typeset = (src: string, display: boolean) => {
  const d = document.createElement(display ? "div" : "span");
  d.className = display ? "display_formula tex" : "tex";
  d.innerHTML = katex.renderToString(src, { throwOnError: false, displayMode: display }); // KaTeX escapes the source; an unparsable formula comes back as red source text
  return d;
};

/** \sc: the lowercase letters of a heading are capitals at 0.8 of the size (the style's .p-sc), as the style's MARKUP does for the PDF. */
const caps = (heading: PMNode, start: number, out: Decoration[]) => heading.forEach((c, off) => {
  if (c.isText) for (const m of c.text!.matchAll(/[a-z]+/g)) out.push(Decoration.inline(start + off + m.index!, start + off + m.index! + m[0].length, { class: "p-sc" }));
});

export const printed = new Plugin<boolean>({
  key,
  state: { init: () => false, apply: (tr, on) => tr.getMeta(key) ?? on },
  props: {
    decorations(state) {
      if (!key.getState(state)) return DecorationSet.empty;
      const { doc, selection } = state, out: Decoration[] = [], bib = new Set<string>();
      caps(doc.child(HEAD.title), headPos(doc, HEAD.title), out);
      doc.forEach((n, pos) => { if (n.type === S.nodes.section && n.attrs.role === "doc-abstract" && n.firstChild) caps(n.firstChild, pos + 2, out); });
      doc.descendants((n) => { if (n.type === S.nodes.list_item && n.attrs.role === "doc-biblioentry" && n.attrs.id) bib.add(n.attrs.id); });
      // A formula shows typeset until the cursor comes into it, then its source.
      const math = (from: number, to: number, src: string, display: boolean) => {
        if (!src.trim() || (selection.from <= to && selection.to >= from)) return;
        out.push(Decoration.inline(from, to, { class: "tex-src" }));
        out.push(Decoration.widget(from, (view, getPos) => {
          const d = typeset(src, display);
          d.onmousedown = (e) => { e.preventDefault(); view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, (getPos() ?? from) + src.length))); view.focus(); };
          return d;
        }, { side: -1, key: `tex-${display}-${src}`, ignoreSelection: true, stopEvent: () => true }));
      };
      doc.descendants((n, pos) => {
        if (n.type === S.nodes.display_math) { math(pos + 1, pos + n.nodeSize - 1, n.textContent, true); return false; }
        if (n.isTextblock) {
          let run: { from: number; src: string } | null = null;
          const end = (to: number) => { if (run) math(run.from, to, run.src, false); run = null; };
          n.forEach((c, off) => {
            const from = pos + 1 + off;
            if (c.isText && S.marks.math.isInSet(c.marks)) { run ??= { from, src: "" }; run.src += c.text; } else end(from);
          });
          end(pos + 1 + n.content.size);
        }
        const link = n.isText && n.marks.find((m) => m.type === S.marks.link);
        if (link) { // the same three kinds the style's MARKUP tells apart
          const href = String(link.attrs.href);
          out.push(Decoration.inline(pos, pos + n.nodeSize, { class: href.startsWith("#") ? (bib.has(href.slice(1)) ? "p-cite" : "p-ref") : "p-url" }));
        }
      });
      return DecorationSet.create(doc, out);
    },
  },
});
