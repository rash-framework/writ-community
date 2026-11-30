// Writ's editor draws a style's byline from the shared RASH byline markup (byline() in @rash-framework/styles), the same the PDF uses, for every style listed in BYLINE.
// The author nodes stay in the page, hidden, for selection; clicking a name selects its node. Nothing here knows which style it is.
import { NodeSelection } from "prosemirror-state";
import type { Node as PMNode } from "prosemirror-model";
import type { Decoration, EditorView, NodeView } from "prosemirror-view";
import { byline } from "@writeditor/rash";
import { byline as bylineOf, type BylinePerson } from "@rash-framework/styles";
import { addAuthor } from "@/lib/editor";

type Spec = { sel?: number; date?: string };
const specOf = (decos: readonly Decoration[]): Spec => decos.find((d) => d.spec && "sel" in d.spec)?.spec ?? {};

export function bylineView(style: Parameters<typeof bylineOf>[0]) {
  return (initial: PMNode, view: EditorView, getPos: () => number | undefined, decos: readonly Decoration[]): NodeView => {
    const dom = document.createElement("p"), body = document.createElement("div"), src = document.createElement("span");
    dom.className = "p-authors";
    dom.setAttribute("data-rash-authors", "");
    dom.setAttribute("data-byline", "");
    body.style.display = "contents"; src.className = "authors-src";
    dom.append(body, src);
    let node = initial, offs: number[] = [];

    const render = ({ sel, date }: Spec) => {
      const named = byline(view.state.doc).authors; // trimmed and de-duplicated, in order; a blank chip has no entry
      let k = 0;
      const people: BylinePerson[] = []; offs = [];
      node.forEach((n, off) => { offs.push(off); people.push(String(n.attrs.name).trim() ? named[k++] : { name: "", affiliations: [] }); });
      body.innerHTML = bylineOf(style, people, date); // built from escaped text
      body.querySelectorAll<HTMLElement>("[data-author]").forEach((e) => e.classList.toggle("sel", offs[Number(e.dataset.author)] === sel));
      dom.querySelector(":scope > .add-btn")?.remove();
      if (node.childCount) {
        const add = Object.assign(document.createElement("button"), { type: "button", className: "add-btn", textContent: "+ Add author" });
        add.onclick = () => addAuthor(view.state, view.dispatch);
        dom.insertBefore(add, src);
      }
    };
    render(specOf(decos));
    body.addEventListener("click", (e) => {
      const a = (e.target as HTMLElement).closest<HTMLElement>("[data-author]"), pos = getPos();
      if (!a || pos == null) return;
      view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, pos + 1 + offs[Number(a.dataset.author)])));
      view.focus();
    });
    return {
      dom, contentDOM: src,
      update(n, d) { if (n.type !== node.type) return false; node = n; render(specOf(d as never)); return true; },
      stopEvent: (e) => !src.contains(e.target as Node) && e.target !== dom,
      ignoreMutation: (m) => !src.contains(m.target),
    };
  };
}
