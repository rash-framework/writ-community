"use client";
import { useRef, useState } from "react";
import { zip } from "@/lib/zip";

type Preview = { html: string; source: { kind: "html" | "text"; body: string } };
type Picked = { name: string; blob: Blob; from: "docx" | "latex" | "html" };
const KEEP = /\.(tex|bbl|bib|png|jpe?g|gif|webp)$/i; // what the server's LaTeX import can use
const LIMIT = 14 * 1024 * 1024;
// A rough Writ-like page for the preview; the editor's own paper styles load in the editor, not here.
const PAGE = `<style>body{font:15px/1.55 Georgia,serif;margin:16px;color:#222}h1{font-size:1.5em;margin:1.2em 0 .4em}section section>h1{font-size:1.2em}section section section>h1{font-size:1.05em}
img{max-width:100%}table{border-collapse:collapse}td,th{border:1px solid #bbb;padding:2px 6px}figcaption{font-size:.9em;color:#555}[role=math]{font-family:monospace;color:#245}p[role=math]{margin:.8em 2em}pre{background:#f4f4f4;padding:8px;overflow:auto}</style>`;

/** The RASH header (title, authors) is not in the body, so the preview shows it on top, as the editor does. */
const withHeader = (html: string) => {
  const d = new DOMParser().parseFromString(html, "text/html"), esc = (t: string) => t.replace(/[&<>]/g, (c) => `&#${c.charCodeAt(0)};`);
  const by = [...d.querySelectorAll('meta[name="dc.creator"]')].map((m) => esc(m.getAttribute("content") ?? "")).join(", ");
  return `<h1 style="font-size:1.9em;margin-top:0">${esc(d.title)}</h1>${by ? `<p style="color:#555">${by}</p>` : ""}${d.body.innerHTML}`;
};

/** Pick a file (.docx, .zip, .html, .tex) or a LaTeX folder, see it next to what Writ makes of it, then import. */
export default function ImportDialog({ api, code, busy, onImport, onClose }: { api: string; code: string; busy: boolean; onImport: (body: Blob, from: string) => void; onClose: () => void }) {
  const [picked, setPicked] = useState<Picked | null>(null);
  const [prev, setPrev] = useState<Preview | null>(null);
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(false);
  const fileIn = useRef<HTMLInputElement>(null), dirIn = useRef<HTMLInputElement>(null);

  const show = async (p: Picked) => {
    setPicked(p); setPrev(null); setErr(""); setLoading(true);
    const r = await fetch(`${api}/api/import-preview?from=${p.from}`, { method: "POST", headers: { "X-Writ-Session": code }, body: p.blob }).catch(() => null);
    setLoading(false);
    if (r?.ok) setPrev(await r.json()); else setErr(r ? await r.text() : "Can't reach the server.");
  };
  const choose = async (list: File[]) => {
    if (!list.length) return;
    const folder = !!list[0].webkitRelativePath;
    if (!folder && list.length === 1 && !/\.tex$/i.test(list[0].name)) {
      const f = list[0], from = /\.docx$/i.test(f.name) ? "docx" : /\.zip$/i.test(f.name) ? "latex" : /\.html?$/i.test(f.name) ? "html" : null;
      return from ? show({ name: f.name, blob: f, from }) : setErr("Choose a .docx, .zip, .html or .tex file, or a LaTeX folder.");
    }
    const use = list.filter((f) => KEEP.test(f.name) && f.size < 5 * 1024 * 1024);
    if (use.reduce((n, f) => n + f.size, 0) > LIMIT) return setErr("That folder is too large (15 MB of text and images at most).");
    const files = await Promise.all(use.map(async (f) => ({ name: f.webkitRelativePath || f.name, data: new Uint8Array(await f.arrayBuffer()) })));
    show({ name: folder ? list[0].webkitRelativePath.split("/")[0] : list[0].name, blob: zip(files), from: "latex" });
  };
  const reset = (e: React.ChangeEvent<HTMLInputElement>) => { const l = [...(e.target.files ?? [])]; e.target.value = ""; choose(l); };

  return (
    <div className="fixed inset-0 z-30 grid place-items-center bg-black/30 px-4" onClick={onClose} onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <div role="dialog" aria-modal="true" aria-label="Import a paper" onClick={(e) => e.stopPropagation()} className="flex h-[85vh] w-full max-w-6xl flex-col gap-3 rounded-lg border border-line bg-surface p-5 shadow-xl">
        <h2 className="font-display text-lg font-bold">Import a paper</h2>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <button onClick={() => fileIn.current?.click()} className="h-9 rounded-md border border-line px-3 font-medium hover:bg-accent-soft">Choose file…</button>
          <button onClick={() => dirIn.current?.click()} className="h-9 rounded-md border border-line px-3 font-medium hover:bg-accent-soft">Choose LaTeX folder…</button>
          <span className="text-muted">{picked ? picked.name : "Word (.docx), LaTeX (.zip, .tex or a folder) or RASH (.html)"}</span>
          <input ref={fileIn} type="file" accept=".docx,.zip,.tex,.html,.htm" hidden onChange={reset} />
          <input ref={dirIn} type="file" hidden onChange={reset} {...{ webkitdirectory: "" }} />
        </div>
        {err && <p role="alert" className="text-sm text-red-600">{err}</p>}
        <div className="grid min-h-0 flex-1 gap-3 md:grid-cols-2">
          {(["Your file", "In Writ"] as const).map((title, i) => (
            <section key={title} className="flex min-h-0 flex-col overflow-hidden rounded-md border border-line">
              <h3 className="border-b border-line bg-bg px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-muted">{title}</h3>
              {!picked ? <p className="p-4 text-sm text-muted">Nothing chosen yet.</p> : loading ? <p className="p-4 text-sm text-muted">Converting…</p> : !prev ? null
                : i === 0 && prev.source.kind === "text" ? <pre className="min-h-0 flex-1 overflow-auto p-3 text-xs">{prev.source.body}</pre>
                // sandbox without allow-scripts: an uploaded file can't run code here
                : <iframe title={title} sandbox="" srcDoc={PAGE + (i === 0 ? prev.source.body : withHeader(prev.html))} className="min-h-0 w-full flex-1 bg-white" />}
            </section>
          ))}
        </div>
        <div className="flex justify-end gap-3 text-sm">
          <button onClick={onClose} className="text-muted hover:text-ink">Cancel</button>
          <button disabled={!prev || busy} onClick={() => picked && onImport(picked.blob, picked.from)} className="h-9 rounded-md bg-accent px-4 font-semibold text-white disabled:opacity-50">{busy ? "Importing…" : "Import"}</button>
        </div>
      </div>
    </div>
  );
}
