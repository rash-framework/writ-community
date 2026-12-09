"use client";
import { useEffect, useRef, useState } from "react";
import { STYLES } from "@rash-framework/styles";
import { rashPackage, blind, withViewer } from "@/lib/package";
import { unzipEntry } from "@/lib/zip";
import { notify } from "@/lib/notify";

type Look = keyof typeof STYLES;
type Format = "rash" | "pdf";
const FORMATS: { id: Format; name: string; ext: string }[] = [
  { id: "rash", name: "RASH", ext: ".zip · the HTML page with RASH's own viewer (CSS and JS) and the figures" },
  { id: "pdf", name: "PDF", ext: ".zip · the PDF and the LaTeX source it is built from" },
];
const VIEWER = () => `${location.origin}/rash/`; // public/rash in the web app

/**
 * Tick one or both formats, and blind for review or not. RASH is the page as RASH's own viewer (rash.css and rash.js) draws it; the PDF is compiled by rocs
 * (through the server) from LaTeX in a style chosen here for this export only (the paper's own style is not changed).
 * The right pane shows each ticked format; the PDF preview is the one in the zip, so one compile serves both.
 */
export default function ExportDialog({ current, rash: source, paper, api, access, download, onClose }: {
  current: Look; rash: string; paper: string; api: string; access: string;
  download: (ext: string, body: string | Blob, type: string) => void; onClose: () => void;
}) {
  const [on, setOn] = useState<Format[]>(["pdf"]);
  const [style, setStyle] = useState<string>(current);
  const [anon, setAnon] = useState(false);
  const [tab, setTab] = useState<Format>("pdf");
  const [busy, setBusy] = useState(false);
  // The PDF styles rocs has (GET /api/styles) that compile there; until it answers, or if it can't, the editor's own styles.
  type Offer = { id: string; name: string; pdf: boolean; missing: string[] };
  const [offers, setOffers] = useState<Offer[]>(() => (Object.keys(STYLES) as Look[]).map((id) => ({ id, name: STYLES[id].name, pdf: true, missing: [] })));
  useEffect(() => { fetch(`${api}/api/styles`).then((r) => r.ok ? r.json() : null).then((l) => {
    if (!Array.isArray(l)) return;
    const ok = l.filter((o: Offer) => o.pdf);
    setOffers(ok);
    setStyle((s) => ok.some((o: Offer) => o.id === s) ? s : ok[0]?.id ?? s); // the paper's own style may be one that doesn't compile
  }, () => {}); }, [api]);
  const styleName = offers.find((o) => o.id === style)?.name ?? style;
  const shown = on.includes(tab) ? tab : on[0] ?? null;
  const rash = anon ? blind(source) : source;
  // The LaTeX zip of a style and blindness, compiled once; a string is why it failed, as the server says it.
  // RASH has no LaTeX: its PDF is the page itself, printed by rocs from RASH's CSS, so there is no zip.
  const made = useRef(new Map<string, Promise<{ zip: Blob | null; pdf: Blob | null } | string>>());
  const compiled = () => {
    const q = `style=${style}${anon ? "&anon=1" : ""}`;
    const url = style === "rash" ? `${api}/api/papers/${paper}/pdf?${q}` : `${api}/api/papers/${paper}/latex?zip=1&${q}`;
    if (!made.current.has(url)) made.current.set(url, fetch(url, { headers: { "X-Writ-Session": access } }).then(async (r) => {
      if (!r.ok) return (await r.text()) || `Error ${r.status}`;
      if (style === "rash") return { zip: null, pdf: await r.blob() };
      const zip = await r.blob();
      return { zip, pdf: await unzipEntry(zip, "main.pdf") };
    }, () => "Can't reach the Writ server."));
    return made.current.get(url)!;
  };
  const [view, setView] = useState<{ pdf?: string; failed?: string } | null>(null);
  useEffect(() => {
    if (shown !== "pdf") return;
    let stale = false, href = "";
    setView(null);
    compiled().then((r) => {
      if (stale) return;
      if (typeof r === "string") setView({ failed: r });
      else if (!r.pdf) setView({ failed: "LaTeX did not compile; main.log in the zip says why." });
      else setView({ pdf: href = URL.createObjectURL(new Blob([r.pdf], { type: "application/pdf" })) });
    });
    return () => { stale = true; if (href) URL.revokeObjectURL(href); };
  }, [shown, style, anon]); // eslint-disable-line react-hooks/exhaustive-deps

  const files = on.map((f) => f === "pdf" && style === "rash" ? "a .pdf file" : "a .zip file");
  const toggle = (f: Format) => { setOn((l) => l.includes(f) ? l.filter((x) => x !== f) : [...l, f]); if (!on.includes(f)) setTab(f); };
  const run = async () => {
    setBusy(true);
    if (on.includes("rash")) await rashPackage(rash, VIEWER()).then((z) => download("rash.zip", z, "application/zip"), (e) => notify(`RASH export failed: ${e.message}`));
    if (on.includes("pdf")) {
      const r = await compiled();
      if (typeof r === "string") notify(`PDF export failed: ${r}`);
      else if (!r.zip) download("pdf", r.pdf!, "application/pdf");
      else {
        download("pdf.zip", r.zip, "application/zip");
        if (!r.pdf) notify("The LaTeX source is exported, but it did not compile to a PDF: main.log in the zip says why");
      }
    }
    onClose();
  };

  useEffect(() => { // Escape closes, wherever focus is in the editor's page
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", esc);
    return () => removeEventListener("keydown", esc);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-30 bg-black/30 p-4 md:p-10" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-labelledby="export-title" onClick={(e) => e.stopPropagation()} className="mx-auto flex size-full max-w-7xl flex-col rounded-lg border border-line bg-surface shadow-xl">
        <header className="flex items-center justify-between border-b border-line px-5 py-3">
          <h2 id="export-title" className="font-display text-lg font-bold">Export</h2>
          <button type="button" onClick={onClose} aria-label="Close" title="Close (Esc)" className="grid size-8 place-items-center rounded-md text-xl leading-none text-muted hover:bg-accent-soft hover:text-ink">×</button>
        </header>
        <div className="flex min-h-0 flex-1 gap-4 p-5 max-md:flex-col">
          <div className="flex shrink-0 flex-col gap-4 md:w-72">
            <div role="group" aria-label="Formats" className="grid grid-cols-1 gap-2">
              {FORMATS.map((f) => (
                <button key={f.id} type="button" aria-pressed={on.includes(f.id)} onClick={() => toggle(f.id)} autoFocus={f.id === "pdf"}
                  className={`rounded-md border px-3 py-2 text-left ${on.includes(f.id) ? "border-accent bg-accent-soft text-accent" : "border-line hover:bg-accent-soft"}`}>
                  <span className="block font-medium">{on.includes(f.id) ? "✓ " : ""}{f.name}</span><span className="block text-xs text-muted">{f.id === "pdf" && style === "rash" ? ".pdf · the page as RASH draws it, printed" : f.ext}</span>
                </button>
              ))}
            </div>
            {on.includes("pdf") && <label className="flex items-center gap-2 text-sm">PDF style
              <select value={style} onChange={(e) => setStyle(e.target.value)} className="h-9 flex-1 rounded-md border border-line bg-bg px-2">
                {offers.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              </select>
            </label>}
            <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={anon} onChange={(e) => setAnon(e.target.checked)} className="mt-1" />
              <span>Blind review<span className="block text-xs text-muted">No authors, affiliations or acknowledgements, in every format</span></span></label>
          </div>
          <section aria-label="Preview" className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-md border border-line">
            {shown ? <>
              <div className="flex gap-1 border-b border-line bg-bg px-2 py-1.5 text-xs">
                {FORMATS.filter((f) => on.includes(f.id)).map(({ id, name }) => <button key={id} aria-pressed={shown === id} onClick={() => setTab(id)} className={`rounded px-2 py-0.5 ${shown === id ? "bg-accent-soft font-medium text-accent" : "text-muted hover:text-ink"}`}>{name}</button>)}
              </div>
              {shown === "rash" ? <RashPreview rash={rash} />
                : !view ? <p className="p-4 text-sm text-muted">Compiling the LaTeX…</p>
                : view.failed ? <p className="p-4 text-sm text-danger">No PDF in the {styleName} style: {view.failed}</p>
                : <iframe title="PDF preview" src={view.pdf} className="min-h-0 flex-1" />}
            </> : <p className="p-4 text-sm text-muted">Tick a format to see it.</p>}
          </section>
        </div>
        <footer className="flex items-center justify-end gap-2 border-t border-line px-5 py-3 text-sm">
          <span className="mr-auto text-xs text-muted">{on.length ? `Downloads ${files.length === 2 && files[0] === files[1] ? "two .zip files" : files.join(" and ")}` : "Tick at least one format"}</span>
          <button type="button" onClick={onClose} className="h-9 rounded-md border border-line px-4 hover:bg-accent-soft">Cancel</button>
          <button type="button" disabled={!on.length || busy} onClick={run} className="h-9 rounded-md bg-brand-purple px-4 font-semibold text-white hover:!bg-brand-violet disabled:opacity-50">{busy ? "Exporting…" : "Export"}</button>
        </footer>
      </div>
    </div>
  );
}

/**
 * The paper as RASH's viewer draws it. Not a srcdoc frame: that would inherit the editor's script policy, which runs only scripts
 * carrying its nonce, so rash.js would never draw the header. public/rash/preview.html has its own policy; it asks for the paper
 * once, and a new paper gets a new frame (the key). Sandboxed without same-origin: the paper's page cannot reach the editor.
 */
function RashPreview({ rash }: { rash: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    const ask = (e: MessageEvent) => { if (e.source === frame.current?.contentWindow && e.data === "rash-preview-ready") frame.current!.contentWindow!.postMessage(withViewer(rash), "*"); }; // "*": a sandboxed page's origin is opaque
    addEventListener("message", ask);
    return () => removeEventListener("message", ask);
  }, [rash]);
  // A page narrower than RASH's layout scrolls sideways instead of squeezing it.
  return <div className="min-h-0 flex-1 overflow-auto"><iframe key={rash} ref={frame} title="RASH preview" sandbox="allow-scripts" src="/rash/preview.html" className="block size-full min-w-[960px] bg-white" /></div>;
}
