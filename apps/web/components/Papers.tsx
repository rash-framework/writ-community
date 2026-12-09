"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { API_URL } from "@/lib/urls";
import type { PaperRow } from "@/lib/papers";
import SharePaper from "@/components/SharePaper";
import ImportDialog from "@/components/ImportDialog";
import ThemeToggle from "@/components/ThemeToggle";
import { CHANGELOG, VERSION } from "@/lib/changelog";

const ago = (t: number) => {
  const s = (Date.now() - t) / 1000;
  const [n, u] = s < 60 ? [0, ""] : s < 3600 ? [s / 60, "minute"] : s < 86400 ? [s / 3600, "hour"] : s < 2592000 ? [s / 86400, "day"] : s < 31536000 ? [s / 2592000, "month"] : [s / 31536000, "year"];
  return u ? `${Math.floor(n)} ${u}${Math.floor(n) === 1 ? "" : "s"} ago` : "just now";
};
// A tag's colour comes from its name, so there is nothing to store or pick.
const HUES = ["#6d4fe3", "#2cc9ad", "#e0564a", "#d99a00", "#3b82f6", "#d6409f"];
const hue = (t: string) => HUES[[...t].reduce((h, c) => h + c.charCodeAt(0), 0) % HUES.length];
type View = "inbox" | "all" | "mine" | "archive" | "shared" | "none" | { tag: string }; // all: yours and shared with you; mine: yours only
// Lucide icons (ISC licence, free for commercial use): stroke is currentColor, so they take any text colour.
const ICONS = {
  inbox: <><polyline points="22 12 16 12 14 15 10 15 8 12 2 12" /><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" /></>,
  share: <><circle cx="18" cy="5" r="3" /><circle cx="6" cy="12" r="3" /><circle cx="18" cy="19" r="3" /><line x1="8.59" x2="15.42" y1="13.51" y2="17.49" /><line x1="15.41" x2="8.59" y1="6.51" y2="10.49" /></>,
  file: <><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" /><path d="M14 2v4a2 2 0 0 0 2 2h4" /></>,
  files: <><path d="M20 7h-3a2 2 0 0 1-2-2V2" /><path d="M9 18a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h7l4 4v10a2 2 0 0 1-2 2Z" /><path d="M3 7.6v12.8A1.6 1.6 0 0 0 4.6 22h9.8" /></>,
  archive: <><rect width="20" height="5" x="2" y="3" rx="1" /><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8" /><path d="M10 12h4" /></>,
  users: <><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M22 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></>,
  comment: <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />,
  version: <><circle cx="12" cy="12" r="3" /><line x1="3" x2="9" y1="12" y2="12" /><line x1="15" x2="21" y1="12" y2="12" /></>,
};
const Icon = ({ n, className = "size-3.5" }: { n: keyof typeof ICONS; className?: string }) => <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>{ICONS[n]}</svg>;

/** Profile home: the papers list with tags and archive, in Writ's own look. Papers belong to the signed-in account. */
export default function Papers({ papers: initial, max, code, name, notice = "" }: { papers: PaperRow[]; max: number; code: string; name: string; notice?: string }) {
  const [papers, setPapers] = useState(initial);
  const [view, setView] = useState<View>("all");
  const [q, setQ] = useState("");
  const [err, setErr] = useState(notice);
  const [sort, setSort] = useState<"date" | "title">("date");
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [acct, setAcct] = useState(false);
  type Note = { id: number; paper: string; kind: string; actor: string; label: string; notes: string; at: number; seen: number };
  const [inbox, setInbox] = useState<Note[]>([]);
  // What is new in Writ itself: release notes sit in the Inbox, unread until you open it. shortcut: read state is per browser; a first-ever visit starts as read.
  const [relRead, setRelRead] = useState<string | null>(VERSION);
  useEffect(() => { try { const r = localStorage.getItem("writ-release-read"); if (r) setRelRead(r); else localStorage.setItem("writ-release-read", VERSION); } catch { /* storage blocked: nothing is unread */ } }, []);
  const newReleases = Math.max(0, CHANGELOG.findIndex((c) => c.version === relRead)); // entries above the last one you read (newest first)
  const unread = inbox.filter((n) => !n.seen).length + newReleases;
  const wasInbox = useRef(false);
  useEffect(() => { // what you just read stops counting (and stops being bold) once you leave the Inbox
    if (wasInbox.current && view !== "inbox") { setRelRead(VERSION); setInbox((l) => l.map((n) => ({ ...n, seen: 1 }))); }
    wasInbox.current = view === "inbox";
  }, [view]);
  const inboxOf = inbox.filter((n) => papers.some((p) => p.id === n.paper)); // notes about papers you can no longer open are hidden
  const seeNow = () => { // opening the inbox marks it read; the dots stay until you leave it
    if (inbox.some((n) => !n.seen)) fetch(`${API_URL}/api/notifications`, { method: "POST", headers: { "X-Writ-Session": code } }).catch(() => {});
    try { localStorage.setItem("writ-release-read", VERSION); } catch { /* ignore */ }
  };
  const [rm, setRm] = useState<{ p: PaperRow; x: number; y: number } | null>(null); // row ⋯ menu, fixed-positioned so the table's overflow can't clip it
  const [seen, setSeen] = useState<Record<string, number>>({}); // when this browser last opened each paper; shortcut: per-browser, not synced
  useEffect(() => { try { setSeen(JSON.parse(localStorage.getItem("writ:seen") || "{}")); } catch { /* storage blocked: no markers */ } }, []);
  const markSeen = (id: string) => { try { localStorage.setItem("writ:seen", JSON.stringify({ ...seen, [id]: Date.now() })); } catch { /* ignore */ } };

  const patch = async (id: string, change: Partial<Pick<PaperRow, "tags" | "archived">>) => {
    const before = papers;
    setPapers((ps) => ps.map((p) => (p.id === id ? { ...p, ...change } : p)));
    const r = await fetch(`${API_URL}/api/papers/${id}`, { method: "PATCH", headers: { "X-Writ-Session": code, "Content-Type": "application/json" }, body: JSON.stringify(change) }).catch(() => null);
    if (!r?.ok) { setPapers(before); setErr(r ? await r.text() : "Can't reach the server."); } else setErr("");
  };

  const remove = async (p: PaperRow) => {
    if (!confirm(`Delete "${p.title || "Untitled paper"}" permanently? Its text and history can't be recovered.`)) return;
    const r = await fetch(`${API_URL}/api/papers/${p.id}`, { method: "DELETE", headers: { "X-Writ-Session": code } }).catch(() => null);
    if (r?.ok) { setPapers((ps) => ps.filter((x) => x.id !== p.id)); setErr(""); } else setErr(r ? await r.text() : "Can't reach the server.");
  };

  const [agentCmd, setAgentCmd] = useState<{ title: string; text: string; value: string } | null>(null);
  const editorKey = async () => {
    const r = await fetch(`${API_URL}/api/editor-key`, { method: "POST", headers: { "X-Writ-Session": code } }).catch(() => null);
    if (!r?.ok) return setErr(r ? await r.text() : "Can't reach the server.");
    setErr("");
    setAgentCmd({ title: "Edit in VS Code", text: `In VS Code or VSCodium, install the Writ extension, run “Writ: Open paper” and paste this key. It is shown only now. Unlike an agent key it writes as you (${name}): your edits apply directly and are attributed to you. Making a new key stops the old one.`, value: await r.text() });
  };
  const [dlg, setDlg] = useState<{ paper: PaperRow } | null>(null);
  const call = (path: string, method: string, body?: object, raw?: BodyInit) =>
    fetch(`${API_URL}/api/papers${path && !path.startsWith("?") ? "/" : ""}${path}`, { method, headers: { "X-Writ-Session": code, ...(body && { "Content-Type": "application/json" }) }, body: raw ?? (body && JSON.stringify(body)) }).catch(() => null);
  const fail = async (r: Response | null) => setErr(r ? await r.text() : "Can't reach the server.");
  const router = useRouter();
  const [menu, setMenu] = useState(false);
  const [tpl, setTpl] = useState<string | null>(null); // template search text; null = modal closed
  const [busy, setBusy] = useState(false);
  const [importing, setImporting] = useState(false);
  // Blank, or a .docx / zipped LaTeX project converted by the server, or a RASH .html file; either way the paper exists before the editor opens.
  const create = async (body?: Blob, from?: string) => {
    setMenu(false); setTpl(null); setBusy(true);
    const r = await call(from ? `?from=${from}` : "", "POST", undefined, body);
    if (r?.ok) return router.push(`/editor/${await r.text()}`);
    setBusy(false); fail(r);
  };
  const share = (p: PaperRow) => setDlg({ paper: p });

  const mine = papers.filter((p) => !p.shared);
  const live = mine.filter((p) => !p.archived);
  const tags = [...new Set(live.flatMap((p) => p.tags))].sort();
  const inView = (p: PaperRow) => view === "inbox" ? false : view === "shared" ? p.shared : view === "all" ? p.shared || !p.archived : p.shared ? false : view === "archive" ? p.archived : !p.archived && (view === "mine" || (view === "none" ? !p.tags.length : p.tags.includes(view.tag)));
  const shown = papers.filter((p) => inView(p) && (p.title || "Untitled paper").toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => sort === "title" ? (a.title || "Untitled paper").localeCompare(b.title || "Untitled paper") : b.updated_at - a.updated_at);
  const picked = shown.filter((p) => sel.has(p.id) && !p.shared);
  const pickable = shown.filter((p) => !p.shared);
  const bulkArchive = async () => { for (const p of picked) await patch(p.id, { archived: view !== "archive" }); setSel(new Set()); };
  const bulkDelete = async () => {
    if (!confirm(`Delete ${picked.length} paper${picked.length === 1 ? "" : "s"} permanently? Text and history can't be recovered.`)) return;
    for (const p of picked) {
      const r = await fetch(`${API_URL}/api/papers/${p.id}`, { method: "DELETE", headers: { "X-Writ-Session": code } }).catch(() => null);
      if (r?.ok) setPapers((ps) => ps.filter((x) => x.id !== p.id)); else return setErr(r ? await r.text() : "Can't reach the server.");
    }
    setSel(new Set()); setErr("");
  };
  const full = max > 0 && mine.length >= max; // max 0: no cap
  const same = (a: View, b: View) => JSON.stringify(a) === JSON.stringify(b);
  const nav = (v: View, label: string, n?: number, dot?: string, icon?: keyof typeof ICONS) => (
    <button key={label} onClick={() => setView(v)} aria-current={same(view, v) ? "page" : undefined} className={`flex items-center gap-2 rounded-md px-3 py-2 text-left text-sm ${same(view, v) ? "bg-accent-soft font-semibold text-accent" : "hover:bg-accent-soft"}`}>
      {dot && <span className="size-2.5 shrink-0 rounded-full" style={{ background: dot }} />}{icon && <Icon n={icon} />}<span className="min-w-0 flex-1 truncate">{label}</span>{n !== undefined && <span className="text-muted">{n}</span>}
    </button>
  );

  return (
    <div className="flex min-h-dvh bg-bg text-ink">
      <aside className="hidden w-60 shrink-0 flex-col gap-1 border-r border-line bg-surface p-4 sm:flex">
        <Link href="/" className="mb-4 flex items-center gap-2 px-2 font-display text-lg font-bold">
          <span className="grid size-7 place-items-center rounded-md bg-accent text-sm text-white">W</span>Writ
        </Link>
        <button onClick={() => { setView("inbox"); seeNow(); }} aria-current={view === "inbox" ? "page" : undefined} className={`flex items-center gap-2 rounded-md px-3 py-2 text-left text-sm ${view === "inbox" ? "bg-accent-soft font-semibold text-accent" : "hover:bg-accent-soft"}`}>
          <Icon n="inbox" /><span className="min-w-0 flex-1">Inbox</span>{unread > 0 && <span className="rounded bg-accent px-1.5 text-xs font-semibold text-white">{unread}</span>}
        </button>
        {nav("mine", "My papers", live.length, undefined, "file")}
        {nav("all", "All papers", live.length + papers.length - mine.length, undefined, "files")}
        {nav("shared", "Shared with you", papers.length - mine.length, undefined, "users")}
        {nav("archive", "Archive", mine.length - live.length, undefined, "archive")}
        <p className="mt-5 px-3 text-xs font-semibold uppercase tracking-wide text-muted">Your tags</p>
        {tags.map((t) => nav({ tag: t }, t, live.filter((p) => p.tags.includes(t)).length, hue(t)))}
        {nav("none", "Uncategorized", live.filter((p) => !p.tags.length).length)}
      </aside>
      <main className="min-w-0 flex-1 px-4 py-6 sm:px-8">
        <div className="flex items-center justify-between gap-3">
          <h1 className="font-display text-2xl font-bold">{view === "inbox" ? "Inbox" : view === "archive" ? "Archive" : view === "shared" ? "Shared with you" : view === "mine" ? "My papers" : view === "none" ? "Uncategorized" : typeof view === "object" ? view.tag : "All papers"}</h1>
          <div className="flex items-center gap-2">
          <ThemeToggle />
          <div className="relative text-sm" onKeyDown={(e) => e.key === "Escape" && setAcct(false)}>
            <button onClick={() => setAcct(!acct)} aria-haspopup="menu" aria-expanded={acct} className="flex items-center gap-2 rounded-full border border-line bg-surface py-1 pl-1 pr-3">
              <span className="grid size-6 place-items-center rounded-full text-[11px] font-semibold text-white" style={{ background: hue(name) }}>{name.replace(/^Guest\s*/, "G").slice(0, 2).toUpperCase()}</span>{name} ▾
            </button>
            {acct && <>
              <div className="fixed inset-0 z-10" onClick={() => setAcct(false)} />
              <div role="menu" className="absolute right-0 z-20 mt-1 w-48 rounded-lg border border-line bg-surface p-1 shadow-xl">
                <button role="menuitem" autoFocus onClick={() => { setAcct(false); editorKey(); }} className="block w-full rounded-md px-3 py-2 text-left hover:bg-accent-soft">Key for VS Code</button>
                <form action="/logout" method="post"><button role="menuitem" className="block w-full rounded-md px-3 py-2 text-left hover:bg-accent-soft">Sign out</button></form>
              </div>
            </>}
          </div>
          </div>
        </div>
        <select aria-label="View" value={JSON.stringify(view)} onChange={(e) => setView(JSON.parse(e.target.value))} className="mt-3 h-10 w-full rounded-md border border-line bg-surface px-3 sm:hidden">
          {([["inbox", "Inbox"], ["mine", "My papers"], ["all", "All papers"], ["shared", "Shared with you"], ["archive", "Archive"], ...tags.map((t) => [{ tag: t }, t]), ["none", "Uncategorized"]] as [View, string][]).map(([v, l]) => <option key={l} value={JSON.stringify(v)}>{l}</option>)}
        </select>
        {err && <p role="alert" className="mt-3 rounded-md bg-danger/10 px-3 py-2 text-sm text-danger">{err}</p>}
        {view === "inbox" ? (
          <ul className="mt-4 divide-y divide-line rounded-lg border border-line bg-surface">
            {inboxOf.map((n) => {
              const p = papers.find((x) => x.id === n.paper)!;
              return (
                <li key={n.id}>
                  <Link href={`/editor/${n.paper}`} onClick={() => markSeen(n.paper)} className="flex gap-3 px-4 py-3 hover:bg-accent-soft">
                    <Icon n={n.kind === "share" ? "share" : n.kind === "comment" || n.kind === "reply" ? "comment" : "version"} className={`mt-0.5 size-3.5 shrink-0 ${n.seen ? "text-muted" : "text-accent"}`} />
                    <span className="min-w-0 flex-1">
                      <span className={`block ${n.seen ? "" : "font-semibold"}`}>{n.actor || "Someone"} {n.kind === "share" ? "shared" : n.kind === "comment" ? "commented on" : n.kind === "reply" ? "replied in" : <>saved version “{n.label}” of</>} {p.title || "Untitled paper"}{n.kind === "share" && " with you"}</span>
                      {n.notes && <span className="mt-1 block whitespace-pre-wrap text-sm text-muted">{n.notes}</span>}
                    </span>
                    <span className="shrink-0 text-xs text-muted">{ago(n.at)}</span>
                  </Link>
                </li>
              );
            })}
            {CHANGELOG.slice(0, 3).map((c, i) => (
              <li key={c.version} className="flex gap-3 px-4 py-3">
                <Icon n="version" className={`mt-0.5 size-3.5 shrink-0 ${i < newReleases ? "text-accent" : "text-muted"}`} />
                <span className="min-w-0 flex-1"><span className={`block ${i < newReleases ? "font-semibold" : ""}`}>Writ {c.version}</span>
                  <ul className="mt-1 list-disc pl-4 text-sm text-muted">{c.notes.map((t) => <li key={t}>{t}</li>)}</ul></span>
              </li>
            ))}
          </ul>
        ) : <>
        <div className="mt-4 flex items-center gap-3">
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search in this view…" aria-label="Search papers" className="h-10 min-w-0 flex-1 rounded-md border border-line bg-surface px-3" />
          <select aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value as "date" | "title")} className="h-10 w-28 rounded-md border border-line bg-surface px-2 text-sm sm:w-auto"><option value="date">Last modified</option><option value="title">Title</option></select>
          {max > 0 && <span className="hidden text-sm text-muted sm:inline">{mine.length} / {max} papers</span>}
          {full ? <span title={`Limit: ${max} papers. Delete a paper to free a slot (archiving doesn't).`} className="grid h-10 shrink-0 cursor-not-allowed place-items-center rounded-md bg-accent/40 px-4 font-semibold text-white">New paper</span>
            : (
              <div className="relative shrink-0" onKeyDown={(e) => e.key === "Escape" && setMenu(false)}>
                <div className="flex">
                  <button onClick={() => create()} disabled={busy} className="h-10 rounded-l-md bg-accent px-4 font-semibold text-white disabled:opacity-60">{busy ? "Creating…" : "New paper"}</button>
                  <button onClick={() => setMenu(!menu)} disabled={busy} aria-label="More ways to start" aria-haspopup="menu" aria-expanded={menu} className="h-10 rounded-r-md border-l border-white/30 bg-accent px-2 text-white disabled:opacity-60">▾</button>
                </div>
                {menu && <>
                  <div className="fixed inset-0 z-10" onClick={() => setMenu(false)} />
                  <div role="menu" className="absolute right-0 z-20 mt-1 w-56 rounded-lg border border-line bg-surface p-1 text-sm shadow-xl">
                    <button role="menuitem" onClick={() => { setMenu(false); setImporting(true); }} className="block w-full rounded-md px-3 py-2 text-left hover:bg-accent-soft">Import…</button>
                    <button role="menuitem" onClick={() => { setMenu(false); setTpl(""); }} className="block w-full rounded-md px-3 py-2 text-left hover:bg-accent-soft">From template…</button>
                  </div>
                </>}
              </div>
            )}
        </div>
        {picked.length > 0 && (
          <div role="status" className="mt-4 flex flex-wrap items-center gap-3 rounded-md bg-accent-soft px-4 py-2 text-sm">
            <span className="font-semibold">{picked.length} selected</span>
            <button onClick={bulkArchive} className="text-accent hover:underline">{view === "archive" ? "Restore" : "Archive"}</button>
            <button onClick={bulkDelete} className="text-danger hover:underline">Delete</button>
            <button onClick={() => setSel(new Set())} className="ml-auto text-muted hover:text-ink">Clear</button>
          </div>
        )}
        {shown.length === 0 ? (
          <div className="mt-4 rounded-lg border border-dashed border-line bg-surface px-6 py-12 text-center">
            <p className="font-semibold">{q.trim() ? `No papers match “${q.trim()}”.` : (view === "all" || view === "mine") && !mine.length ? "No papers yet" : view === "shared" ? "Nothing has been shared with you yet." : view === "archive" ? "Nothing archived." : "No papers here."}</p>
            {!q.trim() && (view === "all" || view === "mine") && !mine.length && !full && (
              <p className="mt-3 text-sm text-muted"><button onClick={() => create()} className="rounded-md bg-accent px-3 py-1.5 font-semibold text-white">Start a blank paper</button> or use ▾ to import a Word file.</p>
            )}
          </div>
        ) : (
        <div className="mt-4 overflow-x-auto rounded-lg border border-line bg-surface">
          <table className="w-full text-left text-sm">
            <thead className="text-muted"><tr className="border-b border-line"><th className="w-10 py-3 pl-4"><input type="checkbox" aria-label="Select all" disabled={!pickable.length} checked={pickable.length > 0 && picked.length === pickable.length} onChange={(e) => setSel(e.target.checked ? new Set(pickable.map((p) => p.id)) : new Set())} /></th><th className="px-4 py-3 font-semibold">Title</th><th className="px-4 py-3 font-semibold">Authors &amp; modifications</th><th className="px-4 py-3 font-semibold">Last modified</th><th className="px-4 py-3" /></tr></thead>
            <tbody>
              {shown.map((p) => (
                <tr key={p.id} className={`border-b border-line last:border-0 hover:bg-accent-soft ${dlg?.paper.id === p.id ? "bg-accent-soft outline outline-2 -outline-offset-2 outline-accent" : ""}`}>
                  <td className="w-10 py-3 pl-4">{!p.shared && <input type="checkbox" aria-label={`Select ${p.title || "Untitled paper"}`} checked={sel.has(p.id)} onChange={(e) => setSel((s0) => { const n = new Set(s0); if (e.target.checked) n.add(p.id); else n.delete(p.id); return n; })} />}</td>
                  <td className="px-4 py-3">
                    {seen[p.id] < p.updated_at && p.actor !== name && <span title="Edited since you last opened it" aria-label="Edited since you last opened it" className="mr-2 inline-block size-2 rounded-full bg-accent" />}
                    <Link href={`/editor/${p.id}`} onClick={() => markSeen(p.id)} className="font-medium hover:text-accent">{p.title || "Untitled paper"}</Link>
                    {p.shared && <span className="ml-2 rounded bg-accent-soft px-2 py-0.5 text-xs text-accent">Shared</span>}
                    {p.tags.map((t) => (
                      <span key={t} className="ml-2 inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs" style={{ background: `${hue(t)}26`, color: hue(t) }}>
                        {t}<button aria-label={`Remove tag ${t}`} disabled={p.shared} onClick={() => patch(p.id, { tags: p.tags.filter((x) => x !== t) })}>×</button>
                      </span>
                    ))}
                    {!p.shared && p.tags.length < 5 && (
                      <input aria-label="Add tag" placeholder="+ tag" maxLength={24} className="ml-2 w-16 rounded bg-transparent px-1 text-xs placeholder:text-muted"
                        onKeyDown={(e) => { const v = e.currentTarget.value.trim(); if (e.key === "Enter" && v) { patch(p.id, { tags: [...new Set([...p.tags, v])] }); e.currentTarget.value = ""; } }} />
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {p.authors.length ? (
                      <span className="flex -space-x-1.5" aria-label={p.authors.join(", ")}>
                        {p.authors.slice(0, 4).map((a, i) => (
                          <span key={i} title={a} className="grid size-7 place-items-center rounded-full border-2 border-surface text-[11px] font-semibold text-white" style={{ background: hue(a) }}>
                            {a.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase()}
                          </span>
                        ))}
                        {p.authors.length > 4 && <span title={p.authors.slice(4).join(", ")} className="grid size-7 place-items-center rounded-full border-2 border-surface bg-line text-[11px] font-semibold text-muted">+{p.authors.length - 4}</span>}
                      </span>
                    ) : <span className="text-muted">None yet</span>}
                    <span className="mt-1 block text-xs text-muted" title={p.contributors.join(", ")}>{p.edits} {p.edits === 1 ? "edit" : "edits"}{p.contributors.length > 0 && ` by ${p.contributors.length} ${p.contributors.length === 1 ? "contributor" : "contributors"}`}</span>
                  </td>
                  <td className="max-w-56 truncate whitespace-nowrap px-4 py-3 text-muted" title={p.actor ? `${ago(p.updated_at)} by ${p.actor}` : undefined}>{ago(p.updated_at)}{p.actor && ` by ${p.actor}`}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-right text-xs">
                    {!p.shared && <>
                      <button onClick={() => share(p)} className="text-muted hover:text-accent">{p.sharing ? "Sharing" : "Share"}</button>
                      <button aria-label="More actions" aria-haspopup="menu" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setRm({ p, x: r.right, y: r.bottom }); }} className="ml-3 rounded px-1.5 text-base leading-none text-muted hover:bg-accent-soft hover:text-accent">⋯</button>
                    </>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        )}
        <p className="mt-4 text-center text-sm text-muted">Showing {shown.length} papers.</p>
        </>}
      </main>
      {rm && <>
        <div className="fixed inset-0 z-10" onClick={() => setRm(null)} />
        <div role="menu" onKeyDown={(e) => e.key === "Escape" && setRm(null)} style={{ top: rm.y + 4, right: window.innerWidth - rm.x }} className="fixed z-20 w-36 rounded-lg border border-line bg-surface p-1 text-sm shadow-xl">
          <button role="menuitem" autoFocus onClick={() => { patch(rm.p.id, { archived: !rm.p.archived }); setRm(null); }} className="block w-full rounded-md px-3 py-2 text-left hover:bg-accent-soft">{rm.p.archived ? "Restore" : "Archive"}</button>
          <button role="menuitem" onClick={() => { remove(rm.p); setRm(null); }} className="block w-full rounded-md px-3 py-2 text-left text-danger hover:bg-accent-soft">Delete…</button>
        </div>
      </>}
      {agentCmd && (
        <div className="fixed inset-0 z-30 grid place-items-center bg-black/30 px-4" onClick={() => setAgentCmd(null)} onKeyDown={(e) => e.key === "Escape" && setAgentCmd(null)}>
          <div role="dialog" aria-modal="true" aria-label="Connect an agent" onClick={(e) => e.stopPropagation()} className="w-full max-w-xl space-y-3 rounded-lg border border-line bg-surface p-5 shadow-xl">
            <h2 className="font-display text-lg font-bold">{agentCmd.title}</h2>
            <p className="text-sm text-muted">{agentCmd.text}</p>
            <pre className="overflow-x-auto rounded-md border border-line bg-bg p-3 text-xs">{agentCmd.value}</pre>
            <div className="flex justify-between text-sm">
              <button onClick={() => navigator.clipboard?.writeText(agentCmd.value).catch(() => {})} className="rounded-md bg-accent px-3 py-1.5 font-semibold text-white">Copy</button>
              <button onClick={() => setAgentCmd(null)} className="text-muted hover:text-ink">Close</button>
            </div>
          </div>
        </div>
      )}
      {tpl !== null && (
        <div className="fixed inset-0 z-30 grid place-items-center bg-black/30 px-4" onClick={() => setTpl(null)} onKeyDown={(e) => e.key === "Escape" && setTpl(null)}>
          <div role="dialog" aria-modal="true" aria-label="Choose a template" onClick={(e) => e.stopPropagation()} className="w-full max-w-md space-y-3 rounded-lg border border-line bg-surface p-5 shadow-xl">
            <h2 className="font-display text-lg font-bold">New paper from a template</h2>
            <input type="search" value={tpl} onChange={(e) => setTpl(e.target.value)} placeholder="Search templates…" aria-label="Search templates" autoFocus className="h-9 w-full rounded-md border border-line bg-bg px-2 text-sm" />
            {"blank paper".includes(tpl.trim().toLowerCase()) ? (
              <button onClick={() => create()} className="block w-full rounded-md border border-line px-3 py-2 text-left hover:bg-accent-soft"><span className="font-medium">Blank paper</span><span className="block text-xs text-muted">An empty paper with an untitled first section.</span></button>
            ) : <p className="text-sm text-muted">No template matches.</p>}
            <div className="text-right text-sm"><button onClick={() => setTpl(null)} className="text-muted hover:text-ink">Close</button></div>
          </div>
        </div>
      )}
      {importing && <ImportDialog api={API_URL} code={code} busy={busy} onImport={(b, from) => create(b, from)} onClose={() => setImporting(false)} />}
      {dlg && <SharePaper paper={dlg.paper.id} title={dlg.paper.title} code={code} name={name} onClose={() => setDlg(null)} onChange={(sharing) => setPapers((ps) => ps.map((x) => (x.id === dlg.paper.id ? { ...x, sharing } : x)))} />}
    </div>
  );
}
