"use client";
// The References panel: search and sort the list, edit one entry, pick how citations read in the text, add or import entries.
import { useMemo, useState } from "react";
import type { EditorView } from "prosemirror-view";
import type { Command } from "prosemirror-state";
import type { Csl } from "@writeditor/rash";
import { insertCite } from "@/lib/editor";
import { references, citeCounts, citeLabel, restyleCites, insertCites, goToCite, addReference, newRefId, updateReference, removeReference, forgetRef, hasReference, bibKey } from "@/lib/references";
import { parseCitation, doiLookup, doiSourceNames, cslText, type Ref } from "@/lib/bibtex";

type Entry = ReturnType<typeof references>[number] & { gone?: boolean }; // gone: pruned from the paper, kept here to cite again
type Name = { family?: string; given?: string; literal?: string };
type Form = { authors: string; year: string; title: string; venue: string; volume: string; issue: string; pages: string; doi: string; url: string };
const SORTS = [["list", "Order in the list"], ["author", "Author A–Z"], ["year", "Year, newest first"], ["title", "Title A–Z"], ["cited", "Most cited"]] as const;
type Sort = (typeof SORTS)[number][0];

const str = (c: Csl | null | undefined, k: string) => (typeof c?.[k] === "string" || typeof c?.[k] === "number" ? String(c[k]) : "");
const yearOf = (c: Csl | null | undefined) => String((c?.issued as { "date-parts"?: unknown[][] } | undefined)?.["date-parts"]?.[0]?.[0] ?? "");
const authorsOf = (c: Csl | null | undefined) => ((c?.author as Name[]) ?? []);
const nameLine = (a: Name) => a.literal ?? [a.family, a.given].filter(Boolean).join(", ");
const toForm = (c: Csl | null): Form => ({ authors: authorsOf(c).map(nameLine).join("\n"), year: yearOf(c), title: str(c, "title"), venue: str(c, "container-title") || str(c, "publisher"), volume: str(c, "volume"), issue: str(c, "issue"), pages: str(c, "page"), doi: str(c, "DOI"), url: str(c, "URL") });
const parseName = (l: string): Name => { const t = l.trim(); if (t.includes(",")) { const [family, ...g] = t.split(","); return { family: family.trim(), given: g.join(",").trim() }; } const w = t.split(/\s+/); return w.length > 1 ? { family: w.at(-1), given: w.slice(0, -1).join(" ") } : { literal: t }; };
/** The form back to CSL-JSON, keeping whatever else the entry already carried (citation key, type). */
const toCsl = (f: Form, base: Csl | null): Csl => {
  const c: Csl = { ...base, title: f.title.trim(), author: f.authors.split("\n").filter((l) => l.trim()).map(parseName), "container-title": f.venue.trim(), volume: f.volume.trim(), issue: f.issue.trim(), page: f.pages.trim(), DOI: f.doi.trim().replace(/^https?:\/\/(dx\.)?doi\.org\//i, ""), URL: f.url.trim() };
  c.type ??= f.venue.trim() ? "article-journal" : "document";
  const y = parseInt(f.year, 10);
  if (y) c.issued = { "date-parts": [[y]] }; else delete c.issued;
  for (const k of Object.keys(c)) if (c[k] === "" || (Array.isArray(c[k]) && !(c[k] as unknown[]).length)) delete c[k];
  return c;
};
const input = "w-full rounded-md border border-line bg-bg px-2 py-1.5 text-sm";
const btn = "rounded-md px-2.5 py-1 text-sm hover:bg-accent-soft disabled:cursor-not-allowed disabled:opacity-40";

function EntryForm({ initial, text, onSave, onCancel, label }: { initial: Csl | null; text?: string; onSave: (text: string, csl: Csl | null) => void; onCancel: () => void; label: string }) {
  const [f, setF] = useState<Form>(toForm(initial)), [t, setT] = useState(text ?? "");
  const plain = !initial && text !== undefined; // an entry saved as plain text has no fields to edit
  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const ok = plain ? !!t.trim() : !!f.title.trim();
  const field = (k: keyof Form, name: string, ph = "") => <label className="flex min-w-0 flex-1 flex-col gap-0.5 text-xs font-medium text-muted">{name}<input value={f[k]} onChange={set(k)} placeholder={ph} className={`${input} font-normal text-ink`} /></label>;
  return (
    <form className="flex flex-col gap-2 rounded-md border border-line bg-bg p-2" onSubmit={(e) => { e.preventDefault(); if (!ok) return; if (plain) return onSave(t, null); const c = toCsl(f, initial); onSave(cslText(c), c); }}
      onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), onCancel())}>
      {plain ? <label className="flex flex-col gap-0.5 text-xs font-medium text-muted">Reference text<textarea autoFocus rows={4} value={t} onChange={(e) => setT(e.target.value)} className={`${input} font-normal text-ink`} /></label> : <>
        <label className="flex flex-col gap-0.5 text-xs font-medium text-muted">Authors, one per line (Family, Given)<textarea autoFocus rows={3} value={f.authors} onChange={set("authors")} placeholder={"Rivera, Ana\nChen, Wei"} className={`${input} font-normal text-ink`} /></label>
        <div className="flex gap-2">{field("year", "Year", "2024")}{field("doi", "DOI", "10.1234/abc")}</div>
        {field("title", "Title")}
        {field("venue", "Journal, book or publisher")}
        <div className="flex gap-2">{field("volume", "Volume")}{field("issue", "Issue")}{field("pages", "Pages")}</div>
        {field("url", "URL", "https://")}
      </>}
      <div className="flex gap-1"><button disabled={!ok} className={`${btn} bg-brand-purple font-medium text-white hover:!bg-brand-violet`}>{label}</button><button type="button" onClick={onCancel} className={`${btn} text-muted`}>Cancel</button></div>
    </form>
  );
}

function ImportRefs({ listed, add, canCite }: { listed: (r: Ref) => boolean; add: (r: Ref[]) => void; canCite: boolean }) {
  const [tab, setTab] = useState<"text" | "doi">("text");
  const [found, setFound] = useState<Ref[]>([]), [picked, setPicked] = useState<Set<number>>(new Set()), [draft, setDraft] = useState<{ csl: Csl; raw: string } | null>(null);
  const [doi, setDoi] = useState(""), [full, setFull] = useState(""), [msg, setMsg] = useState("");
  const show = (l: Ref[]) => { setFound(l); setPicked(new Set(l.flatMap((x, i) => (listed(x) ? [] : [i])))); setMsg(l.length ? "" : "Nothing found"); };
  const chosen = found.filter((x, i) => picked.has(i) && !listed(x));
  const tabs = [["text", "Full text", true], ["doi", "DOI", true], ["bibtex", "BibTeX", false]] as const;
  const done = () => { setFound([]); setDraft(null); setFull(""); setDoi(""); setMsg(""); };
  const why = canCite ? undefined : "Put the cursor in the text first: added references are cited there";
  return (
    <div className="flex flex-col gap-2 rounded-md border border-line p-2 text-sm">
      <div role="tablist" aria-label="Import from" className="flex gap-1 border-b border-line">
        {tabs.map(([k, l, on]) => <button key={k} role="tab" type="button" disabled={!on} title={on ? undefined : "Coming soon"} aria-selected={tab === k} onClick={() => { setTab(k as typeof tab); setFound([]); setDraft(null); setMsg(""); }} className={`-mb-px border-b-2 px-2.5 py-1 disabled:cursor-not-allowed disabled:opacity-40 ${tab === k ? "border-accent font-medium text-accent" : "border-transparent text-muted enabled:hover:text-ink"}`}>{l}</button>)}
      </div>
      {tab === "text" && (draft
        ? <EntryForm key={draft.raw} initial={draft.csl} label="Add & cite" onCancel={() => setDraft(null)} onSave={(text, csl) => { const x = { key: "", csl: csl!, text }; if (listed(x)) setMsg("Already in references"); else if (!canCite) setMsg(why!); else { add([x]); done(); } }} />
        : <div className="flex flex-col gap-2">
          <textarea value={full} onChange={(e) => setFull(e.target.value)} rows={4} placeholder="Paste a reference, e.g. Rivera, A., & Chen, W. (2024). Title. Journal, 12(3), 45–67. https://doi.org/…" aria-label="Reference full text" className={input} />
          <button disabled={!full.trim()} onClick={() => setDraft({ csl: parseCitation(full), raw: full })} className={`${btn} self-start bg-accent-soft`}>Read fields</button></div>)}
      {tab === "doi" && <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); setMsg(`Looking up on ${doiSourceNames().join(", ")}…`); doiLookup(doi).then((x) => { show([x]); setMsg(`Found on ${x.source}`); }).catch((err) => setMsg((err as Error).message || "DOI lookup failed")); }}>
        <input value={doi} onChange={(e) => setDoi(e.target.value)} placeholder="10.1234/abc or https://doi.org/…" aria-label="DOI" className={`${input} min-w-0 flex-1`} /><button disabled={!doi.trim()} className={`${btn} bg-accent-soft`}>Look up</button></form>}
      {msg && <p role="status" className="text-xs text-muted">{msg}</p>}
      {found.length > 0 && <div className="flex flex-col gap-1">
        <ul className="max-h-56 overflow-auto">{found.map((x, i) => {
          const dup = listed(x);
          return <li key={i} className="flex items-start gap-2 border-b border-line py-1.5 text-xs last:border-0">
            <input type="checkbox" aria-label={`Select ${x.csl.title ?? "entry"}`} disabled={dup} checked={picked.has(i) && !dup} onChange={(e) => setPicked((s) => { const n = new Set(s); if (e.target.checked) n.add(i); else n.delete(i); return n; })} className="mt-0.5" />
            <span className="min-w-0 flex-1 text-muted">{x.text}{dup && <b className="ml-1 font-medium text-ink">already in references</b>}</span>
          </li>;
        })}</ul>
        <button disabled={!chosen.length || !canCite} title={why} onClick={() => { add(chosen); done(); }} className={`${btn} self-start bg-brand-purple text-white hover:!bg-brand-violet`}>Add &amp; cite {chosen.length}</button>
      </div>}
    </div>
  );
}

export default function References({ view, run, can }: { view: EditorView | null; run: (c: Command) => void; can: (c: Command) => boolean }) {
  const [q, setQ] = useState(""), [sort, setSort] = useState<Sort>("list"), [editing, setEditing] = useState<string | null>(null), [open, setOpen] = useState(false), [del, setDel] = useState<string | null>(null);
  const doc = view?.state.doc, all = doc ? references(doc) : [], counts = doc ? citeCounts(doc) : new Map<string, number>();
  const kept = [...(view ? bibKey.getState(view.state)?.kept ?? [] : [])]; // pruned from the paper when their last citation went; still citable
  const refs: Entry[] = [...all, ...kept.filter(([, k]) => !all.some((r) => r.text === k.text)).map(([id, k], i): Entry => ({ id, n: all.length + i + 1, text: k.text, csl: k.csl, pos: -1, gone: true }))];
  const line = (r: Entry) => (r.csl ? cslText(r.csl) : r.text); // the system's line, however the entry was added
  const shown = useMemo(() => {
    const w = q.trim().toLowerCase().split(/\s+/).filter(Boolean), cmp: Record<Sort, (a: Entry, b: Entry) => number> = {
      list: (a, b) => a.n - b.n,
      author: (a, b) => nameLine(authorsOf(a.csl)[0] ?? { literal: "~" }).localeCompare(nameLine(authorsOf(b.csl)[0] ?? { literal: "~" })) || a.n - b.n,
      year: (a, b) => Number(yearOf(b.csl) || 0) - Number(yearOf(a.csl) || 0) || a.n - b.n,
      title: (a, b) => (str(a.csl, "title") || a.text).localeCompare(str(b.csl, "title") || b.text),
      cited: (a, b) => (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0) || a.n - b.n,
    };
    return refs.filter((r) => { const hay = `${line(r)} ${r.text} ${r.csl ? JSON.stringify(r.csl) : ""}`.toLowerCase(); return w.every((x) => hay.includes(x)); }).sort(cmp[sort]); // full text: the line and every stored field
  }, [refs, counts, q, sort]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!view) return null;
  const addRefs = (xs: { text: string; csl?: Csl | null }[]) => { // add, then cite them together at the cursor
    const ids = xs.flatMap((x) => { const id = newRefId(); run(addReference(x.csl ? { text: x.text, csl: x.csl } : x.text, id)); return references(view.state.doc).some((r) => r.id === id) ? [id] : []; }); // the list is sorted, so the new one is not always last
    run(insertCites(ids, "numeric"));
  };
  const listed = (x: Ref) => all.some((r) => r.text === x.text) || hasReference(view.state.doc, x.csl);
  const readOnly = !can(addReference("x"));
  const canCite = can(insertCite("x", ""));
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-hidden p-3">
      <div className="flex shrink-0 items-center gap-1.5">
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search the full reference…" aria-label="Search references" className={`${input} min-w-0 flex-1`} />
        <button onClick={() => setOpen(!open)} aria-expanded={open} disabled={readOnly} className={`${btn} border border-line`}>Import</button>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
        <label className="flex items-center gap-1">Sort<select value={sort} onChange={(e) => setSort(e.target.value as Sort)} className="rounded-md border border-line bg-bg px-1.5 py-1 text-ink">{SORTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <span className="ml-auto">{shown.length === refs.length ? `${refs.length} references` : `${shown.length} of ${refs.length}`}</span>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-auto overscroll-contain">
      {open && <ImportRefs listed={listed} add={addRefs} canCite={canCite} />}
      <ol className="flex flex-col">
        {shown.map((r, k) => {
          const n = counts.get(r.id) ?? 0;
          return (
            <li key={`${k}${r.id}`} className="border-b border-line py-2 text-sm">
              {editing === r.id
                ? <EntryForm initial={r.csl} text={r.text} label="Save" onCancel={() => setEditing(null)} onSave={(text, csl) => { run(updateReference(r.id, text, csl)); setEditing(null); }} />
                : <>
                  <div className="flex items-start gap-2">
                    <span className="w-7 shrink-0 text-xs font-medium text-muted">{r.gone ? "–" : `[${r.n}]`}</span>
                    <p className="min-w-0 flex-1 break-words leading-snug">{line(r)}</p>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-1 pl-9 text-xs">
                    <button disabled={!can(insertCite(r.id, ""))} onClick={() => (r.gone ? addRefs([r]) : run(insertCite(r.id, citeLabel(r, "numeric"))))} title={r.gone ? "Cite it at the cursor (adds it back to the paper's references)" : "Insert a citation at the cursor"} className="rounded-md px-1.5 py-0.5 font-medium text-accent hover:bg-accent-soft disabled:opacity-40">Cite</button>
                    {!r.gone && <button disabled={readOnly} onClick={() => { setEditing(r.id); setDel(null); }} className="rounded-md px-1.5 py-0.5 text-muted hover:bg-accent-soft hover:text-ink disabled:opacity-40">Edit</button>}
                    {del === r.id
                      ? <><button onClick={() => { if (r.gone) run(forgetRef(r.id)); else { run(removeReference(r.id)); run(restyleCites("numeric")); } setDel(null); }} className="rounded-md px-1.5 py-0.5 font-medium text-danger hover:bg-accent-soft">{n ? `Delete (cited ${n}×, links removed)` : "Delete"}</button><button onClick={() => setDel(null)} className="px-1 text-muted">Keep</button></>
                      : <button disabled={readOnly} onClick={() => setDel(r.id)} className="rounded-md px-1.5 py-0.5 text-muted hover:bg-accent-soft hover:text-danger disabled:opacity-40">Delete</button>}
                    <span className="ml-auto">{r.gone ? <span className="text-remote-ink" title="Not in the paper's references until you cite it again">not cited</span> : <button disabled={!n} onClick={() => run(goToCite(r.id))} title="Go to the first citation" className="text-muted enabled:hover:text-accent enabled:hover:underline">cited {n}×</button>}</span>
                  </div>
                </>}
            </li>
          );
        })}
        {!shown.length && <li className="py-3 text-sm text-muted">{refs.length ? `Nothing matches “${q.trim()}”.` : "No references yet. Use Import."}</li>}
      </ol>
      {sort !== "list" && refs.length > 1 && <p className="text-xs text-muted">Sorting changes this list only. The bibliography in the paper keeps its order.</p>}
      </div>
    </div>
  );
}
