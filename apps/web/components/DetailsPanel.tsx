"use client";
// The Details panel: the paper's metadata (saved in its head), then its authors, one collapsible row each, in the order they are printed.
import { TextSelection, NodeSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import type { Node as PMNode } from "prosemirror-model";
import { byline, headPos, HEAD, headField, withHeadField, CREDIT_ROLES, type HeadField, venueField, withVenueField } from "@writeditor/rash";
import { selectedAuthor, addAuthor } from "@/lib/editor";
import { STYLES, type Field } from "@rash-framework/styles";
type Look = keyof typeof STYLES;
import Btn from "@/components/Btn";
import Panel from "@/components/Panel";

export default function DetailsPanel({ view, canEdit, template }: { view: EditorView | null; canEdit: boolean; template: Look }) {
  if (!view) return null;
  return <div className="flex min-h-0 flex-1 flex-col overflow-auto">
    <div className="flex flex-col gap-2 p-3"><Metadata view={view} template={template} /></div>
    <div className="border-t border-line"><h3 className="px-3 pt-3 text-xs font-semibold uppercase tracking-wide text-muted">Authors</h3><Authors view={view} canEdit={canEdit} /></div>
  </div>;
}

function Metadata({ view: v, template }: { view: EditorView; template: Look }) {
  const setHead = (items: string) => v.dispatch(v.state.tr.setNodeAttribute(headPos(v.state.doc, HEAD.meta) - 1, "items", items));

        const fields: [HeadField, string, string, string?][] = [["type", "Article type", "Research article"], ["date", "Publication date", "", "date"], ["doi", "DOI", "10.1234/example"],
          ["license", "License URL", "https://creativecommons.org/licenses/by/4.0/"], ["language", "Language", "en"]];
        return <>
          <p className="text-xs text-muted">Saved in the paper's head as RASH metadata. Google Scholar tags are generated from these on export.</p>
          {fields.map(([k, label, hint, type]) => (
            <label key={k} className="flex flex-col gap-1 text-sm font-medium">{label}
              <input type={type ?? "text"} value={headField(v.state.doc, k)} placeholder={hint}
                onChange={(e) => v.dispatch(v.state.tr.setNodeAttribute(headPos(v.state.doc, HEAD.meta) - 1, "items", withHeadField(v.state.doc, k, e.target.value)))}
                className="rounded-md border border-line bg-bg p-1.5 font-normal" />
            </label>
          ))}
          {STYLES[template].fields.length > 0 && <p className="pt-2 text-xs text-muted">{STYLES[template].name} fields. Kept in the paper, shown only in this style.</p>}
          {(STYLES[template].fields as readonly Field[]).map((f) => {
            const name = `${template}.${f.id}`, change = (val: string) => setHead(withVenueField(v.state.doc, name, val));
            return (
              <label key={name} className="flex flex-col gap-1 text-sm font-medium">{f.label}
                {f.type === "enum"
                  ? <select value={venueField(v.state.doc, name) || f.default || ""} onChange={(e) => change(e.target.value)} className="rounded-md border border-line bg-bg p-1.5 font-normal">{!f.default && <option value="" />}{f.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
                  : <input value={venueField(v.state.doc, name)} placeholder={f.default} onChange={(e) => change(e.target.value)} className="rounded-md border border-line bg-bg p-1.5 font-normal" />}
              </label>
            );
          })}
        </>;
}

// Keyed by the author's index, not position: others typing above must not remount the form mid-typing. The open row is the selected author.
function Authors({ view: v, canEdit }: { view: EditorView; canEdit: boolean }) {
  const author = selectedAuthor(v.state);
    const base = headPos(v.state.doc, HEAD.authors), list: PMNode[] = [];
        v.state.doc.child(HEAD.authors).forEach((n) => list.push(n));
        const toggle = (pos: number, isOpen: boolean) => v.dispatch(v.state.tr.setSelection(isOpen ? TextSelection.near(v.state.doc.resolve(pos + 1)) : NodeSelection.create(v.state.doc, pos)));
        const moveAuthor = (i: number, d: -1 | 1) => { // swap with the neighbour; an open author stays open at its new place
          const j = i + d, lo = Math.min(i, j), order = [...list];
          [order[i], order[j]] = [order[j], order[i]];
          const at = (k: number) => order.slice(0, k).reduce((t, x) => t + x.nodeSize, base), from = at(lo);
          const tr = v.state.tr.replaceWith(from, from + list[lo].nodeSize + list[lo + 1].nodeSize, [order[lo], order[lo + 1]]);
          if (author?.pos === base + i || author?.pos === base + j) tr.setSelection(NodeSelection.create(tr.doc, at(author.pos === base + i ? j : i)));
          v.dispatch(tr);
        };
        return <div className="flex flex-col py-2">
          {list.map((n, i) => {
            const isOpen = author?.pos === base + i;
            return <div key={i} className="border-b border-line">
              <div className="flex items-center hover:bg-accent-soft">
                <button type="button" aria-expanded={isOpen} onClick={() => toggle(base + i, isOpen)} className="flex min-w-0 flex-1 items-center gap-2 px-3 py-2 text-left text-sm font-medium">
                  <span aria-hidden className="text-xs text-muted">{isOpen ? "▾" : "▸"}</span>
                  <span className={`truncate ${n.attrs.name ? "" : "italic text-muted"}`}>{n.attrs.name || "New author"}</span>
                </button>
                {list.length > 1 && <span className="flex shrink-0 pr-1">
                  <button type="button" aria-label={`Move ${n.attrs.name || "author"} up`} title="Move up" disabled={i === 0 || !canEdit} onClick={() => moveAuthor(i, -1)} className="grid size-7 place-items-center text-muted hover:text-ink disabled:opacity-30">↑</button>
                  <button type="button" aria-label={`Move ${n.attrs.name || "author"} down`} title="Move down" disabled={i === list.length - 1 || !canEdit} onClick={() => moveAuthor(i, 1)} className="grid size-7 place-items-center text-muted hover:text-ink disabled:opacity-30">↓</button>
                </span>}
              </div>
              {isOpen && author && <AuthorForm key={i} view={v} pos={author.pos} node={author.node} />}
            </div>;
          })}
          {!list.length && <p className="px-3 py-2 text-sm text-muted">No authors yet.</p>}
          <Btn className="mx-2 mt-2 self-start text-sm text-accent" onClick={() => addAuthor(v.state, v.dispatch)}>+ Add author</Btn>
        </div>;
}

function AuthorForm({ view, pos, node }: { view: EditorView; pos: number; node: PMNode }) {
  // The author where it is now, not at `pos`: a co-author's update can move it before this form re-renders, and a keystroke in that
  // gap would land in whoever took its old place. The selection follows the author through remote changes.
  const at = () => selectedAuthor(view.state)?.pos ?? pos;
  const set = (key: string, value: string | boolean) => view.dispatch(view.state.tr.setNodeAttribute(at(), key, value));
  const close = () => { view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(at() + 1)))); view.focus(); };
  const own = String(node.attrs.affiliations).split("\n").map((a) => a.trim());
  const shared = byline(view.state.doc).affiliations.filter((a) => !own.includes(a));
  const field = "rounded-md border border-line bg-bg p-1.5 font-normal";
  return (
    <form role="dialog" aria-label="Author details" noValidate onSubmit={(e) => { e.preventDefault(); close(); }} onKeyDown={(e) => e.key === "Escape" && close()}
      className="flex flex-col gap-2 p-3 text-sm">
      {([["name", "Name", "text", "Ada Lovelace"], ["email", "Email", "email", "ada@example.org"], ["orcid", "ORCID", "text", "0000-0002-1825-0097"]] as const).map(([key, label, type, hint]) => (
        <label key={key} className="flex flex-col gap-1 font-medium">{label}
          <input type={type} value={node.attrs[key]} placeholder={hint} autoFocus={key === "name"} onChange={(e) => set(key, e.target.value)} className={field} />
        </label>
      ))}
      <label className="flex flex-col gap-1 font-medium">Affiliations <span className="font-normal text-muted">one per line</span>
        <textarea rows={2} value={node.attrs.affiliations} onChange={(e) => set("affiliations", e.target.value)} className={`resize-y ${field}`} />
      </label>
      {shared.map((a) => (
        <button key={a} type="button" onClick={() => set("affiliations", [String(node.attrs.affiliations).trimEnd(), a].filter(Boolean).join("\n"))}
          className="truncate rounded-md px-1.5 py-0.5 text-left text-xs text-accent hover:bg-accent-soft">+ {a}</button>
      ))}
      <label className="flex items-center gap-2 font-medium">
        <input type="checkbox" checked={!!node.attrs.corresponding} onChange={(e) => set("corresponding", e.target.checked)} className="size-4 accent-accent" />
        Corresponding author
      </label>
      <details className="rounded-md border border-line p-1.5" open={!!node.attrs.roles}>
        <summary className="cursor-pointer font-medium">Contributions <span className="font-normal text-muted">CRediT</span></summary>
        <div className="mt-1.5 flex flex-col gap-1">
          {CREDIT_ROLES.map((r) => {
            const roles = String(node.attrs.roles).split(",").filter(Boolean);
            return <label key={r} className="flex items-center gap-2"><input type="checkbox" checked={roles.includes(r)} className="size-4 accent-accent"
              onChange={(e) => set("roles", (e.target.checked ? [...roles, r] : roles.filter((x) => x !== r)).join(","))} />{r}</label>;
          })}
        </div>
      </details>
      <div className="flex justify-between">
        <button type="button" onClick={() => { const p = at(); view.dispatch(view.state.tr.delete(p, p + 1)); view.focus(); }} className="rounded-md px-2 py-1 text-danger hover:bg-accent-soft">Remove</button>
        <button className="rounded-md bg-accent px-3 py-1 font-medium text-white hover:brightness-110">Done</button>
      </div>
    </form>
  );
}

