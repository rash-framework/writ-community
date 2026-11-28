"use client";
// The Files panel: the paper's images (click one to go to it, or upload another) and the other papers you can open.
import Link from "next/link";
import { NodeSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { images } from "@/lib/editor";
import Panel from "@/components/Panel";

export default function FilesPanel({ v, canEdit, canInsert, onUpload, papers, paper }: {
  v: EditorView | null; canEdit: boolean; canInsert: boolean; onUpload: () => void; papers: { id: string; title: string }[]; paper: string;
}) {
  return (
    <Panel>
          <div className="flex items-center justify-between"><h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Images</h3>
            {canEdit && <button type="button" onClick={onUpload} disabled={!v || !canInsert} title="Insert an image at the cursor" className="rounded-md px-2 py-1 text-xs text-accent hover:bg-accent-soft disabled:opacity-40">Upload image</button>}</div>
          <ul className="-mx-1 mb-2 text-sm">
            {(v ? images(v.state.doc) : []).map((im, i) => (
              <li key={im.pos}><button type="button" onClick={() => { v!.dispatch(v!.state.tr.setSelection(NodeSelection.create(v!.state.doc, im.pos)).scrollIntoView()); v!.focus(); }} title="Go to this figure"
                className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-accent-soft">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {im.src ? <img src={im.src} alt="" className="size-10 shrink-0 border border-line bg-bg object-cover" /> : <span className="size-10 shrink-0 border border-dashed border-line" />}
                <span className="min-w-0"><span className="block truncate">Figure {i + 1}{im.caption && `: ${im.caption}`}</span><span className="block truncate text-xs text-muted">{im.alt || "No alt text"}</span></span></button></li>
            ))}
            {v && !images(v.state.doc).length && <li className="px-2 py-1.5 text-muted">No images yet.</li>}
          </ul>
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Papers</h3>
          <ul className="-mx-1 text-sm">
            {papers.map((p) => (
              <li key={p.id}>
                <Link href={`/editor/${p.id}`} aria-current={p.id === paper ? "page" : undefined} title={`Open ${p.title || "Untitled"}`}
                  className={`block truncate rounded px-2 py-1.5 hover:bg-accent-soft ${p.id === paper ? "bg-accent-soft font-medium text-accent" : ""}`}>📄 {p.title || "Untitled"}</Link>
              </li>
            ))}
            {!papers.length && <li className="px-2 py-1.5 text-muted">Loading papers…</li>}
          </ul>
        </Panel>
  );
}
