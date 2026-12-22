"use client";

import { useEffect, useRef, useState, useCallback, type ReactNode } from "react";
import Link from "next/link";
import { peerOf, colorFor, type Peer } from "../lib/peers.ts";
import { EditorView } from "prosemirror-view";
import { notify } from "@/lib/notify";
import { blockedByCompare, COMPARE_MSG } from "@/lib/compare";
import MarginCards, { centerOn, DRAFT } from "@/components/MarginCards";
import { TextSelection, NodeSelection, type Command, type EditorState } from "prosemirror-state";
import type { Node as PMNode, Slice } from "prosemirror-model";
import * as Y from "yjs";
import { HocuspocusProvider } from "@hocuspocus/provider";
import { ySyncPluginKey } from "y-prosemirror";
import { serializeRASH, outline, toHTML, headPos, HEAD, withHeadField, type OutlineItem, venueField, withVenueField } from "@writeditor/rash";
import { COLLAB_URL, API_URL, createState, diffReplace, editAs, replaceSection, sectionDepth, markSynced, markRemoteEdit, compareTo, versionDoc, diffSpans, summarize, type Summary, type Span, markChanges, markHead, markRuns, plain, getReview, acceptReview, rejectReview, acceptChange, rejectChange, changeCount, insertFigure, images, toggleLink, marks, blocks, undo, redo, toSection, insertCite, openPick, insertFootnote, insertListing, slashKey, selectedAuthor, addAuthor, addStatement, insertSection, addAbstract, insertTable, addAcknowledgements, removeSection, tables, cellRange, removeFloat, inBody } from "@/lib/editor";
import { references, citeLabel, insertCites, insertXref, xrefTargets, setXref, pruneUncited, tidyReferences, bibKey } from "@/lib/references";
import type { Csl } from "@writeditor/rash";
import RefPicker from "@/components/RefPicker";
import SharePaper from "@/components/SharePaper";
import ExportDialog from "@/components/ExportDialog";
import CodeEditor, { lint } from "@/components/CodeEditor";
import { STYLES, BYLINE, MARKUP, screenCss } from "@rash-framework/styles";
type Look = keyof typeof STYLES;
import { setPrinted } from "@/lib/printed";
import "katex/dist/katex.min.css";
import { bylineView } from "@/components/adapters/byline";
import ThemeToggle from "@/components/ThemeToggle";
import FigureResize from "@/components/FigureResize";
import ReviewControls from "@/components/ReviewControls";
import Btn from "@/components/Btn";
import Panel, { Scroll } from "@/components/Panel";
import DetailsPanel from "@/components/DetailsPanel";
import FilesPanel from "@/components/FilesPanel";
import { toBytes, useZoom, useSplitScroll, useChangeCounts } from "@/components/workspace-hooks";
import References from "@/components/References";
import MentionInput, { withMentions, type Person } from "@/components/Mention";
import { RailDock, useLayout, dockWidth, type PanelId, type RailTab } from "@/components/Dock";
import { reportIssueHref } from "@/lib/changelog";
import EditorMenu, { openEditorMenu, type MenuState } from "@/components/EditorMenu";
import ChatPanel from "@/components/ChatPanel";
import WordCount from "@/components/WordCount";
import SelectionBar from "@/components/SelectionBar";
import SuggestionPopover from "@/components/SuggestionPopover";
import ModeBar from "@/components/ModeBar";
import Palette, { ShortcutsHelp, type Cmd } from "@/components/Palette";
import { setSuggest, suggestState, toggleSuggest, suggestReplace, suggestDeletion, suggestionList, acceptSuggestion, rejectSuggestion, acceptAll, rejectAll, acceptIds, rejectIds } from "@/lib/suggest";
import { caps, cards, addComment, reply, setStatus as setThread, editComment, removeComment, activeId, setActive, draftRange, setDraftRange, rangeOf, post, ANNOTATIONS, FILTERS, filterCards, stepId, afterSettle, soleAuthor, sugKind, ago, type Ann, type Role, type Filter } from "@/lib/comments";

type Version = { id: number; label: string; actor: string; kind: string; at: number };
type Change = { actor: string; kind: string; from: number; to: number; edits: number; firstId: number; lastId: number };

const store = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};

export default function Workspace({ paper, access: initialAccess, user }: { paper: string; access: string; user: string }) {
  const access = initialAccess; // the session lasts 30 days; when it ends the server closes the socket and you sign in again
  const accessRef = useRef(access);
  const mount = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const sourceFocused = useRef(false);
  const name = user; // who you are comes from your account
  const [status, setStatus] = useState<"connecting" | "online" | "offline">("connecting");
  const [peers, setPeers] = useState<Peer[]>([]);
  const [items, setItems] = useState<OutlineItem[]>([]);
  const [source, setSource] = useState("");
  const [changes, setChanges] = useState<Change[]>([]);
  const [versions, setVersions] = useState<Version[]>([]);
  const [vlabel, setVlabel] = useState("");
  const [vnotes, setVnotes] = useState("");
  const [vnote, setVnote] = useState("");
  const [cnote, setCnote] = useState("");
  const [hFilter, setHFilter] = useState<"all" | "named">("all");
  const [hAuthor, setHAuthor] = useState("all");
  const [naming, setNaming] = useState(false);
  const [cmpPick, setCmpPick] = useState<number[]>([]); // lastIds of the two History rows to compare
  const [activeVer, setActiveVer] = useState<number | null>(null);
  const [activeRow, setActiveRow] = useState<number | null>(null); // the History row whose changes are marked in the page
  // A History row marks what its run of edits changed, in the page (and in Split), against the paper as it is now. Nothing expands.
  const openRow = async (c: Change) => {
    const view = viewRef.current;
    if (!view) return;
    if (activeRow === c.lastId) { if (getReview(view.state)?.version) view.dispatch(acceptReview(view.state)); return setActiveRow(null); } // clicking it again clears its marks
    setActiveRow(c.lastId); setActiveVer(null); setCnote("");
    try {
      const r = await fetch(`${API_URL}/api/papers/${paper}/diff?from=${c.firstId}&to=${c.lastId}`, { headers: { "X-Writ-Session": access } });
      if (!r.ok) throw new Error();
      const j = await r.json(), before = versionDoc(toBytes(j.before));
      // The paper's creation has no "before": nothing to compare with, and "undo" would blank the paper (Split cannot serialize it either).
      if (!before.childCount) { setActiveRow(null); return notify("That is where the paper began: there is nothing before it to compare with.", "info"); }
      // Only this package's own changes are marked, not everything since: find them in today's paper by their text (it has moved on), in order and each once,
      // and mark against the paper with just them undone. Edits rewritten since are not found: then they are left out and the note says so.
      const after = versionDoc(toBytes(j.after)), own: Span[] = [], cum: Span[] = [], cur = view.state.doc;
      diffSpans(before, after, 0, 0, own); diffSpans(before, cur, 0, 0, cum);
      const txt = (d: typeof after, sp: Span) => d.textBetween(sp.from, Math.min(sp.to, d.content.size), " ").trim() || sp.old.content.textBetween(0, sp.old.content.size, " ").trim()
        || d.textBetween(Math.max(0, sp.from - 20), Math.min(sp.to + 20, d.content.size), "¶").trim(); // a paragraph break has no text of its own: find it by the text around it
      const mine: Span[] = []; let next = 0;
      for (const o of own) {
        const u = txt(after, o), k = cum.findIndex((sp, i) => i >= next && u && (txt(cur, sp).includes(u) || u.includes(txt(cur, sp))) && txt(cur, sp));
        if (k >= 0) { mine.push(cum[k]); next = k + 1; }
      }
      let base = before; // nothing found, or the undo does not fit the paper any more: everything since this package began
      if (mine.length) try { const tr = view.state.tr; for (const sp of mine.slice().reverse()) tr.replace(sp.from, sp.to, sp.old); base = tr.doc; } catch { /* keep everything since */ }
      setCnote(base !== before && mine.length < own.length ? "Some of these edits were rewritten since and are not marked." : base === before && mine.length < own.length ? "These edits were rewritten since: the marks show everything since they began." : "");
      view.dispatch(compareTo(view.state.tr, base, `${c.actor}’s edits at ${new Date(c.to).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`, "Undo these edits"));
      const rs = getReview(view.state)?.spans ?? [];
      setRvIdx(0);
      if (rs[0]) { view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(rs[0].from)))); centerOn(view, canvas.current, rs[0].from); }
    } catch { setActiveRow(null); notify("Could not load those changes."); }
  };
  const [papers, setPapers] = useState<{ id: string; title: string; role?: Role }[]>([]);
  const role: Role = papers.find((p) => p.id === paper)?.role ?? "editor", cap = caps(role); // the server says; editor until it does
  const roleRef = useRef(cap); roleRef.current = cap;
  const ydocRef = useRef<Y.Doc | null>(null);
  const [showResolved, setShowResolved] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [replyText, setReplyText] = useState("");
  const [editing, setEditing] = useState<string | null>(null); // the comment or reply being rewritten by its author
  const [editText, setEditText] = useState("");
  const [replyTo, setReplyTo] = useState<string | null>(null); // the card whose reply box is open
  const [draft, setDraft] = useState<{ kind: "comment" | "suggest"; text: string; note: string } | null>(null); // the composer card at the top of the Review panel
  // The styles a PDF compiles in (rocs, GET /api/styles); until it answers, or if it can't, every style.
  const [shown, setShown] = useState<Look[]>(SHOWN);
  useEffect(() => { fetch(`${API_URL}/api/styles`).then((r) => r.ok ? r.json() : null).then((l) => Array.isArray(l) && setShown(SHOWN.filter((id) => l.some((o: { id: string; pdf: boolean }) => o.id === id && o.pdf))), () => {}); }, []);
  useEffect(() => { fetch(`${API_URL}/api/papers`, { headers: { "X-Writ-Session": access } }).then((r) => r.ok ? r.json() : Promise.reject()).then((d) => setPapers(d.papers.filter((p: { archived: boolean }) => !p.archived))).catch(() => {}); }, [access]);
  const { layout, patch, move } = useLayout();
  const [sharing, setSharing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [mode, setMode] = useState<"visual" | "split">("visual"); // Document (the page) or Split (the page beside code / PDF)
  const [unsynced, setUnsynced] = useState(0);
  const [palette, setPalette] = useState(false);
  const [keys, setKeys] = useState(false);
  const [pick, setPick] = useState<"cite" | "xref" | null>(null); // the Cite / Cross-reference picker
  useEffect(() => { const f = (e: Event) => setPick((e as CustomEvent<"cite" | "xref">).detail); addEventListener("writ:pick", f); return () => removeEventListener("writ:pick", f); }, []);
  const [hint, setHint] = useState(false); // first-run tip, once per browser
  useEffect(() => { if (!store.get("writeditor:hint")) setHint(true); }, []);
  const [rvIdx, setRvIdx] = useState(0);
  const [tip, setTip] = useState<{ i: number; x: number; y: number } | null>(null); // the change you clicked, and where
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setPalette((o) => !o); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  // Split needs the width: the left sidebar folds away for it and comes back with Visual (unless you opened or closed it yourself meanwhile).
  const foldedLeft = useRef(false);
  const setView = (m: "visual" | "split") => {
    setMode(m);
    if (m === "split" && !layout.closed.left) { foldedLeft.current = true; patch({ closed: { ...layout.closed, left: true } }); }
    else if (m !== "split" && foldedLeft.current) { foldedLeft.current = false; patch({ closed: { ...layout.closed, left: false } }); }
  };
  const splitRef = useRef<HTMLDivElement>(null);
  const [splitW, setSplitW] = useState<number | null>(null); // Split pane width in px; null = 45%
  const [, force] = useState(0);


  const loadVersions = useCallback(() => {
    fetch(`${API_URL}/api/papers/${paper}/versions`, { headers: { "X-Writ-Session": accessRef.current } }).then((r) => r.ok ? r.json() : Promise.reject()).then(setVersions).catch(() => {});
  }, [paper]);
  useEffect(loadVersions, [loadVersions]);
  const [saving, setSaving] = useState(false);
  const saveVersion = async () => {
    if (saving) return; // a double click must not save twice
    setSaving(true);
    const r = await fetch(`${API_URL}/api/papers/${paper}/versions`, { method: "POST", headers: { "X-Writ-Session": access }, body: JSON.stringify({ label: vlabel, notes: vnotes }) });
    if (r.ok) { setVlabel(""); setVnotes(""); setVnote(`Saved “${vlabel.trim()}”.`); loadVersions(); } else setVnote(await r.text());
    setSaving(false);
  };
  const compare = async (ver: Version) => {
    const r = await fetch(`${API_URL}/api/papers/${paper}/versions/${ver.id}`, { headers: { "X-Writ-Session": access } });
    const view = viewRef.current;
    if (!r.ok || !view) return setCnote("Could not load that version.");
    const base = versionDoc(new Uint8Array(await r.arrayBuffer()));
    setCnote(base.eq(view.state.doc) ? `No changes since “${ver.label}”.` : "");
    view.dispatch(compareTo(view.state.tr, base, `Since “${ver.label}”`, `Restore “${ver.label}”`));
    setRvIdx(0);
    setActiveVer(ver.id); setActiveRow(null); setCmpPick([]);
  };
  // Two History rows: what happened between them. The marks in the page are against the paper as it is now, so they only show when the later row is the newest.
  const compareRange = async () => {
    const view = viewRef.current, [a, b] = cmpPick.map((id) => changes.findIndex((c) => c.lastId === id)).sort((p, q) => p - q); // newest first: a is the later row
    if (!view || a < 0 || b < 0) return;
    const r = await fetch(`${API_URL}/api/papers/${paper}/diff?from=${changes[b].firstId}&to=${changes[a].lastId}`, { headers: { "X-Writ-Session": access } });
    if (!r.ok) return setCnote("Could not load those changes.");
    const j = await r.json(), before = versionDoc(toBytes(j.before)), m = summarize(before, versionDoc(toBytes(j.after)));
    const t = (c: Change) => new Date(c.to).toLocaleString([], { dateStyle: "short", timeStyle: "short" });
    setCnote(`${t(changes[b])} → ${t(changes[a])}: ${m.n < 0 ? "created the paper" : `${m.n} change${m.n === 1 ? "" : "s"}, +${m.add} −${m.del} words${m.secs.length ? ` in ${m.secs.join(", ")}` : ""}`}.${a === 0 || !before.childCount ? "" : " Marks in the page need the newest row as the later end."}`);
    if (a === 0 && before.childCount) view.dispatch(compareTo(view.state.tr, before, `Since ${t(changes[b])}`, "Undo these edits"));
    setActiveRow(null); setActiveVer(null); setCmpPick([]); setRvIdx(0);
  };
  const loadHistory = useCallback(() => {
    fetch(`${API_URL}/api/papers/${paper}/history`, { headers: { "X-Writ-Session": accessRef.current } }).then((r) => r.ok ? r.json() : Promise.reject()).then(setChanges).catch(() => {});
  }, [paper]);

  // Editor + collaboration lifecycle.
  useEffect(() => {
    if (!name || !mount.current) return;
    const ydoc = new Y.Doc();
    ydocRef.current = ydoc;
    const onAnns = () => force((x) => x + 1);
    ydoc.getMap(ANNOTATIONS).observe(onAnns);
    let historyTimer: ReturnType<typeof setTimeout>;
    const provider = new HocuspocusProvider({
      url: COLLAB_URL, name: paper, document: ydoc, token: () => JSON.stringify({ actor: name, code: accessRef.current }), // read on every (re)connect
      onAuthenticationFailed: ({ reason }) => window.location.assign(reason === "No such paper" ? "/?paper=missing" : "/?login=expired#login"), // not shared with you (or deleted), else the session ended or the account was removed
      // The server closed this paper but not the socket (sharing changed, session ended): the provider never asks again by itself, so the tab
      // stopped saving while it looked online. Ask again: a member resyncs with their new role, a refused one goes to onAuthenticationFailed.
      onClose: () => { if (provider.configuration.websocketProvider.status === "connected") void provider.sendToken(); },
      onUnsyncedChanges: ({ number }) => setUnsynced(number),
      onStatus: ({ status }) => setStatus(status === "connected" ? "online" : status === "connecting" ? "connecting" : "offline"),
      onStateless: ({ payload }) => {
        // Server announces every change with its actor; refresh the folded history at most every 500ms.
        const m = JSON.parse(payload);
        if (m.type === "versions") return loadVersions(); // a co-author saved one
        if (m.type !== "change") return;
        clearTimeout(historyTimer); historyTimer = setTimeout(loadHistory, 500);
        if (m.kind !== "system" && (m.kind !== "human" || m.actor !== name) && viewRef.current) viewRef.current.dispatch(markRemoteEdit(viewRef.current.state.tr, m.actor, m.kind === "agent"));
      },
      onSynced: loadHistory, // the server claims a new paper on first connect; asking earlier is a 404
      onAwarenessChange: ({ states }) => setPeers(states.map((s) => peerOf(s.user)).filter((p): p is Peer => !!p)),
    });
    provider.setAwarenessField("user", { name, color: colorFor(name) });

    // The References panel is the paper's library: every entry the author added, saved in the Y.Doc; the bibliography itself shows only what the text cites.
    const library = ydoc.getMap<{ text: string; csl: Csl | null }>("library");
    let libraryLoaded = false;
    const saveLibrary = () => {
      if (!libraryLoaded || !roleRef.current.edit) return;
      const kept = viewRef.current && bibKey.getState(viewRef.current.state)?.kept;
      if (!kept) return;
      ydoc.transact(() => {
        for (const [id, e] of kept) if (library.get(id)?.text !== e.text) library.set(id, e);
        for (const id of [...library.keys()]) if (!kept.has(id)) library.delete(id);
      });
    };
    let syncTimer: ReturnType<typeof setTimeout>;
    const view = new EditorView(mount.current, {
      state: createState(ydoc, provider),
      attributes: { spellcheck: "true", "aria-label": "Paper" },
      editable: () => roleRef.current.edit, // commenters and viewers read; the server refuses their writes too
      // `this`, not `view`: y-prosemirror dispatches during construction, before `view` is assigned.
      dispatchTransaction(this: EditorView, tr) {
        if (this.isDestroyed) return; // late Yjs updates can arrive while React tears the view down
        const left = !tr.getMeta(ySyncPluginKey) && tr.selectionSet && selectedAuthor(this.state); // only your own move, never a co-author's update, leaves an author
        this.updateState(this.state.apply(tr));
        if (left && roleRef.current.edit) { // leaving an author with nothing filled in drops it, so "+ Add author" then Esc leaves no blank author behind
          const at = tr.mapping.mapResult(left.pos), n = this.state.doc.nodeAt(at.pos);
          if (!at.deleted && selectedAuthor(this.state)?.pos !== at.pos && n?.type.name === "author" && ["name", "email", "orcid", "affiliations"].every((k) => !String(n.attrs[k]).trim())) this.dispatch(this.state.tr.delete(at.pos, at.pos + 1));
        }
        force((x) => x + 1); // toolbar enabled states
        if (!tr.docChanged && !tr.getMeta(bibKey)) return;
        saveLibrary();
        if (!tr.docChanged) return;
        clearTimeout(syncTimer);
        syncTimer = setTimeout(() => {
          setItems(outline(this.state.doc));
          if (!sourceFocused.current) setSource(serializeRASH(this.state.doc)); // don't clobber what someone is typing
        }, 150);
      },
    });
    viewRef.current = view;
    view.dispatch(setSuggest(view.state.tr, false, name)); // Suggesting starts off; suggestions are by you
    provider.on("synced", () => {
      view.dispatch(view.state.tr.setMeta(bibKey, { lib: [...library.entries()] }));
      libraryLoaded = true;
      if (roleRef.current.edit) { pruneUncited(view.state, (t) => view.dispatch(t)); tidyReferences(view.state, (t) => view.dispatch(t)); } // older papers and imports: duplicate ids, order, a renamed heading
      saveLibrary();
      view.dispatch(markSynced(view.state.tr));
      setItems(outline(view.state.doc));
      setSource(serializeRASH(view.state.doc));
    });
    return () => { clearTimeout(syncTimer); clearTimeout(historyTimer); view.destroy(); provider.destroy(); ydoc.destroy(); viewRef.current = null; };
  }, [name, paper, loadHistory, loadVersions]);

  useEffect(() => { viewRef.current?.setProps({}); }, [cap.edit]); // re-read `editable` once the role is known
  const annMap = () => ydocRef.current!.getMap<Ann>(ANNOTATIONS);
  // Composer: a draft card at the top of the Review panel; the selected text stays highlighted in the page while it is open.
  const blocked = () => blockedByCompare(!!viewRef.current && !!getReview(viewRef.current.state)?.version); // a comparison is open: comment/suggest/accept are off, say so
  const toggleSug = () => { if (!blocked()) run(toggleSuggest); };
  const openDraft = (kind: "comment" | "suggest", initial?: string) => {
    const v = viewRef.current;
    if (!v || !cap.comment || blocked()) return;
    const { from, to, empty } = v.state.selection;
    if (empty) return notify(kind === "comment" ? "Select the text to comment on" : "Select the text to replace", "info");
    if (kind === "comment" && cap.edit && !can(addComment(annMap(), name, "x"))) return notify("Nothing in that selection can carry a comment (code and images cannot)", "info");
    v.dispatch(setDraftRange(v.state.tr, { from, to }));
    setDraft({ kind, text: initial ?? (kind === "suggest" ? v.state.doc.textBetween(from, to, " ") : ""), note: "" });
    openPanel("suggestions");
  };
  const startComment = () => openDraft("comment");
  const startSuggest = (initial?: string) => openDraft("suggest", initial);
  const cancelDraft = () => { const v = viewRef.current; setDraft(null); if (v) { v.dispatch(setDraftRange(v.state.tr, null)); v.focus(); } };
  const postDraft = (del = false) => {
    const v = viewRef.current, r = v && draftRange(v.state);
    if (!v || !draft || !r) return;
    const quote = v.state.doc.textBetween(r.from, r.to, " "), text = draft.text.trim(), note = draft.note.trim();
    if (draft.kind === "comment" ? !text : !del && (!draft.text || draft.text === quote)) return notify(draft.kind === "comment" ? "Write the comment first" : "Change the text first", "info");
    v.dispatch(setDraftRange(v.state.tr.setSelection(TextSelection.create(v.state.doc, r.from, r.to)), null)); // the commands act on the selection
    setDraft(null);
    if (draft.kind === "comment") {
      if (cap.edit) run(addComment(annMap(), name, text));
      else post(API_URL, access, paper, "comments", { quote, text }).then((ok) => ok || notify("Could not add the comment"));
      return;
    }
    if (cap.edit) {
      if (!(del ? suggestDeletion : suggestReplace(draft.text))(v.state, v.dispatch, v)) return notify("This text cannot carry a suggestion", "info");
      const id = suggestionList(v.state.doc).find((s) => s.pos === r.from)?.id;
      if (note && id) reply(annMap(), name, id, note);
      v.focus();
    } else post(API_URL, access, paper, "suggestions", { quote, replacement: del ? "" : draft.text }).then((ok) => ok ? (note ? post(API_URL, access, paper, "comments", { quote, text: note }) : undefined) : notify("Could not send the suggestion"));
  };
  const startRef = useRef({ startComment, startSuggest }); startRef.current = { startComment, startSuggest };
  useEffect(() => { const h = () => startRef.current.startComment(); document.addEventListener("writ-comment", h); return () => document.removeEventListener("writ-comment", h); }, []);
  // Alt+ArrowDown / Alt+ArrowUp (editor keymap) and the panel's Previous/Next: select and scroll to the next open item, its card highlighted.
  const openCards = () => { const v = viewRef.current; return v ? filterCards(cards(v.state.doc, Object.fromEntries(ydocRef.current?.getMap<Ann>(ANNOTATIONS) ?? []) as Record<string, Ann>), filter, name) : []; };
  const goTo = (id: string | null) => {
    const v = viewRef.current; if (!v || !id) return;
    const r = rangeOf(v.state.doc, id);
    v.dispatch(setActive(r ? v.state.tr.setSelection(TextSelection.create(v.state.doc, r.from, r.to)) : v.state.tr, id));
    v.focus();
    openPanel("suggestions");
    if (r) centerOn(v, canvas.current, r.from); // the page scrolls; the margin cards follow it
    requestAnimationFrame(() => { const c = document.querySelector(`[data-card="${CSS.escape(id)}"]`); if (c && !c.closest("[data-rail]")) c.scrollIntoView({ block: "nearest" }); }); // stacked list only
  };
  const step = (dir: 1 | -1) => { const v = viewRef.current; goTo(stepId(openCards(), v ? activeId(v.state) : null, dir)); };
  const stepRef = useRef(step); stepRef.current = step;
  useEffect(() => { const h = (e: Event) => stepRef.current((e as CustomEvent<1 | -1>).detail); document.addEventListener("writ-step", h); return () => document.removeEventListener("writ-step", h); }, []);
  const settle = (cmd: Command, id: string) => { if (blocked()) return; const next = afterSettle(openCards(), id); run(cmd); goTo(next); };
  const run = (cmd: Command) => { const v = viewRef.current; if (v) { cmd(v.state, v.dispatch, v); v.focus(); } };
  const can = (cmd: Command) => { const v = viewRef.current; return !!v && cmd(v.state, undefined, v); };

  // HTML pane -> editor (debounced). The editor -> HTML direction lives in dispatchTransaction.
  const sourceTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const onSource = (html: string) => {
    setSource(html);
    clearTimeout(sourceTimer.current);
    sourceTimer.current = setTimeout(() => {
      const v = viewRef.current;
      if (!v || lint(html).some((x) => x.level === "error")) return; // broken markup is parsed leniently into a different paper: keep the paper as it was until the source is well-formed
      try { const tr = diffReplace(v.state, html); if (tr) v.dispatch(tr); } catch { /* mid-typing HTML; wait for more input */ }
    }, 400);
  };

  const jump = (item: OutlineItem) => {
    const v = viewRef.current;
    if (!v) return;
    v.dispatch(v.state.tr.setSelection(TextSelection.near(v.state.doc.resolve(item.pos + 1))));
    (v.nodeDOM(item.pos) as HTMLElement | null)?.scrollIntoView({ behavior: "smooth", block: "start" });
    // Below lg the outline lives in the right rail and covers the page: close it once you have picked where to go.
    if (!matchMedia("(min-width: 1024px)").matches && layout.active.right === "outline") patch({ closed: { ...layout.closed, right: true } });
    v.focus();
  };

  const v = viewRef.current;
  // How the paper is laid out: the page, the preview and the exports follow it. RASH is the plain default; the choice is a head field, so it travels with the paper.
  const styleId = v ? venueField(v.state.doc, "style") : "";
  const template: Look = SHOWN.includes(styleId as Look) ? styleId as Look : "rash"; // a paper whose style is not offered shows as RASH
  const setHead = (items: string) => v && v.dispatch(v.state.tr.setNodeAttribute(headPos(v.state.doc, HEAD.meta) - 1, "items", items));
  // The page is drawn as a real sheet (the style's size and margins), scaled down to fit a narrow window, always followed by an empty second sheet.
  const canvas = useRef<HTMLElement>(null);
  const [fit, setFit] = useState(1);
  const { zoom, setZoom, zoomBy } = useZoom(canvas); // percent, on top of the fit-to-window scale
  const look: Look = template, web = look === "rash"; // the RASH style is the original plain web page (no pages); other styles paginate
  const pg = STYLES[look].page;
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setFit(web ? 1 : Math.min(1, (e.contentRect.width - 32) / (STYLES[look].page.size[0] * 96 / 25.4))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [look, web]);
  // Fixed-height sheets: the paginator (lib/paginate.ts) puts a gap where each page ends, and sets --sheets (at least two: page 1 and an empty page 2).
  const PX = 96 / 25.4, GAP = 16, pageH = pg.size[1] * PX, sheetBg = "#fff";
  const sheetStyle: React.CSSProperties = web ? { maxWidth: 1000, zoom: zoom / 100, background: "var(--surface)", color: "var(--ink)", "--w-ink": "var(--ink)", "--w-muted": "var(--muted)", "--w-accent": "var(--accent)", "--w-line": "var(--line)", "--w-bg": "var(--bg)", padding: "40px 56px 24px", borderRadius: 6 } as React.CSSProperties : { width: `${pg.size[0]}mm`, boxSizing: "border-box", zoom: fit * zoom / 100, padding: pg.margins.map((m) => `${m}mm`).join(" "), "--page-hc": `${pageH - (pg.margins[0] + pg.margins[2]) * PX}px`, "--first-strip": `${pg.first?.strip ?? 0}mm`,
    height: `calc(var(--sheets, 2) * ${pageH}px + (var(--sheets, 2) - 1) * ${GAP}px)`, color: "#000",
    background: `repeating-linear-gradient(to bottom, ${sheetBg} 0, ${sheetBg} ${pageH}px, var(--bg) ${pageH}px, var(--bg) ${pageH + GAP}px)` } as React.CSSProperties;
  const pageData = web ? {} : { "data-page-hc": pageH - (pg.margins[0] + pg.margins[2]) * PX, "data-page-pitch": pageH + GAP, ...(look in MARKUP ? { "data-page-notes": "" } : {}),
    ...(pg.rest ? { "data-page-cols": pg.rest.columns, "data-page-colgap": pg.rest.gap * PX, "data-page-strip": (pg.first?.strip ?? 0) * PX } : {}) }; // columns after page 1: see lib/paginate.ts
  useEffect(() => { // every style's CSS targets .paper-pdf: the page is drawn exactly as the PDF is
    viewRef.current?.setProps({ attributes: { spellcheck: "true", "aria-label": "Paper", class: "paper-pdf" } });
  }, [look, !!v]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { viewRef.current?.setProps({ nodeViews: look in BYLINE ? { authors: bylineView(look) } : {} }); }, [look, !!v]); // a style with its own byline markup
  useEffect(() => { const w = viewRef.current; if (w) w.dispatch(setPrinted(w.state.tr, look in MARKUP).setMeta("addToHistory", false)); }, [look, !!v]); // a style whose PDF markup sets small caps, link boxes and formulas
  // Fields edited right in the page (the sidebar's dropdowns): the article type is the paper's standard field, the rest belong to the style.
  const setKeywords = (text: string) => { if (v) { const at = headPos(v.state.doc, HEAD.keywords); v.dispatch(v.state.tr.replaceWith(at, at + v.state.doc.child(HEAD.keywords).content.size, text.trim() ? v.state.schema.text(text.trim()) : [])); } };
  const pickLook = (l: Look) => v && setHead(withVenueField(v.state.doc, "style", l === "rash" ? "" : l));
  // "+ Add ..." for the title block's missing parts. In the HTML page they sit in its margin; in Document they float at the top of the sheet.
  const focusLine = (i: number) => { if (v) { v.dispatch(v.state.tr.setSelection(TextSelection.create(v.state.doc, headPos(v.state.doc, i)))); v.focus(); } };
  let hasAbstract = false; v?.state.doc.forEach((n) => { hasAbstract ||= n.attrs.role === "doc-abstract"; });
  const chips: [string, () => void][] = v && !web ? [
    ...(v.state.doc.child(HEAD.subtitle).content.size ? [] : [["+ Add subtitle", () => focusLine(HEAD.subtitle)] as [string, () => void]]),
    ["+ Add author", () => run(addAuthor)],
    ...(v.state.doc.child(HEAD.keywords).content.size ? [] : [["+ Add keywords", () => focusLine(HEAD.keywords)] as [string, () => void]]), // a style with a sidebar keeps them there
    ...(hasAbstract ? [] : [["+ Add abstract", () => run(addAbstract)] as [string, () => void]]),
  ] : [];
  const review = v && getReview(v.state);
  // Split shows the same changes: the source and the preview both come from a marked copy of the paper while a review is open.
  const marked = review && v && mode === "split" ? markHead(serializeRASH(markChanges(v.state, review.spans)), serializeRASH(review.base), serializeRASH(v.state.doc)) : null;
  const panelOpen = (["left", "right"] as const).some((s) => !layout.closed[s] && layout.active[s] === "history" && layout[s].includes("history")); // the panel already shows the review: no second bar on the page
  // Closing the Review panel closes the changes it opened (a History row, a version comparison) and people's edits it was showing. An agent's pending edits stay: they still need an accept or reject.
  const wasOpen = useRef(false);
  useEffect(() => {
    const v = viewRef.current;
    if (wasOpen.current && !panelOpen && v) { const r = getReview(v.state); if (r && (r.version || !r.agent)) v.dispatch(acceptReview(v.state)); }
    wasOpen.current = panelOpen;
  }, [panelOpen]); // eslint-disable-line react-hooks/exhaustive-deps
  const changeCounts = useChangeCounts(panelOpen, changes, paper, access, viewRef);
  const restore = (view: EditorView) => { view.dispatch(rejectReview(view.state)); view.focus(); if (review?.version) notify("Paper restored. Press Ctrl+Z to undo.", "info"); };
  const changeText = (st: EditorState, x: { from: number; to: number; old: Slice }) => ({ before: plain(x.old.content), after: plain(st.doc.slice(x.from, x.to).content) });
  // Clicking a marked change (green text or struck-out text) opens what it was and what it is now.
  const clickChange = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = (e.target as HTMLElement).closest(".rv-ins, .rv-del"), view = viewRef.current;
    if (el && !mount.current?.contains(el)) return; // a click inside the popover itself
    if (!el || !view || !review) return setTip(null);
    const pos = view.posAtDOM(el, 0), i = review.spans.findIndex((x) => pos >= x.from && pos <= x.to);
    if (i < 0) return setTip(null);
    const box = e.currentTarget.getBoundingClientRect(), r = el.getBoundingClientRect();
    setRvIdx(i);
    setTip({ i, x: Math.max(8, Math.min(r.left - box.left, box.width - 316)), y: r.bottom - box.top + 6 });
  };
  // When the comparison is gone (Close, Restore, Keep, your own edit), its open row and popover go with it.
  useSplitScroll(canvas, splitRef, mode === "split", !!marked);
  useEffect(() => { if (!review) { setActiveRow(null); setTip(null); } }, [!review]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!tip) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setTip(null);
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [tip]);
  const author = v && selectedAuthor(v.state);
  const crumb = v && (() => { const d = sectionDepth(v.state.selection.$from); return [v.state.doc.child(0).textContent, d ? v.state.selection.$from.node(d).firstChild?.textContent : ""]; })();
  const link: Command = (st, d) => toggleLink(st.doc.rangeHasMark(st.selection.from, st.selection.to, st.schema.marks.link) ? null : d ? prompt("Link (use #id for cross-references)", "https://") : "#")(st, d);
  // Images are embedded in the paper (a data: address), never linked: the paper stays one self-contained RASH file.
  const figure: Command = (st, d) => {
    if (!d) return insertFigure("x", "")(st);
    pickImage.current?.click();
    return true;
  };
  const pickImage = useRef<HTMLInputElement>(null);
  const uploadImage = (f: File) => {
    if (!/^image\/(png|jpe?g|gif|webp)$/.test(f.type)) return notify("Use a PNG, JPEG, GIF or WebP image.");
    if (f.size > 2 * 1024 * 1024) return notify("That image is over 2 MB. Make it smaller first: it is stored inside the paper.");
    const r = new FileReader();
    r.onload = () => run(insertFigure(String(r.result), "", f.name.replace(/\.[^.]+$/, "")));
    r.onerror = () => notify("Could not read that image.");
    r.readAsDataURL(f);
  };
  // Table actions cover the selected rows/columns, like Google Docs. Shared by the toolbar and the right-click menu.
  const range = v && cellRange(v.state), nr = range ? range.r2 - range.r1 + 1 : 1, nc = range ? range.c2 - range.c1 + 1 : 1;
  const rows = (n: number) => n > 1 ? `${n} rows` : "row", cols = (n: number) => n > 1 ? `${n} columns` : "column";
  const tableTools: [string, string, Command][] = [
    ["↑ Row", `Insert ${rows(nr)} above`, tables.addRowAbove], ["↓ Row", `Insert ${rows(nr)} below`, tables.addRow],
    ["← Col", `Insert ${cols(nc)} left`, tables.addColumnLeft], ["→ Col", `Insert ${cols(nc)} right`, tables.addColumn],
    ["− Row", `Delete ${rows(nr)}`, tables.removeRow], ["− Col", `Delete ${cols(nc)}`, tables.removeColumn],
    ["Header", "Toggle header row", tables.toggleHeader], ["Delete table", "Delete table", removeFloat]];
  // Selecting an author shows the Author panel where it already sits, else on the left. AuthorForm takes focus when it mounts.
  const authorKey = v && author ? author.pos - headPos(v.state.doc, HEAD.authors) : null;
  useEffect(() => {
    if (authorKey == null) return;
    patch({ active: { ...layout.active, right: "details" }, closed: { ...layout.closed, right: false } }); // selecting an author opens its form
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authorKey]);
  const [ctx, setCtx] = useState<MenuState | null>(null);
  useEffect(() => {
    if (!ctx) return;
    const close = (e: Event) => { if ((e.target as Element).closest?.("[role=menu]") || (e.type === "keydown" && (e as KeyboardEvent).key !== "Escape")) return; setCtx(null); };
    const ev = ["mousedown", "keydown", "scroll", "resize"];
    ev.forEach((n) => window.addEventListener(n, close, true));
    return () => ev.forEach((n) => window.removeEventListener(n, close, true));
  }, [ctx]);
  const contextMenu = (e: React.MouseEvent) => { const m = openEditorMenu(v, cap, e); if (m) setCtx(m); };
  const menuActions = {
    comment: startComment, suggestEdit: () => startSuggest(), bold: () => run(marks.strong), italic: () => run(marks.em), link: () => run(link),
    accept: (id?: string) => id && settle(acceptSuggestion(id), id), reject: (id?: string) => id && settle(rejectSuggestion(id), id),
    reply: (id?: string) => { if (id) { setReplyTo(id); goTo(id); } }, resolve: (id?: string) => id && !blocked() && setThread(annMap(), id, "resolved"),
  };
  const TB: { label: string; tools: Tool[] }[] = [
    { label: "", tools: [[<Icon d={I.undo} />, "Undo (Ctrl+Z)", undo], [<Icon d={I.redo} />, "Redo (Ctrl+Shift+Z)", redo]] },
    { label: "Inline", tools: [
      [<b className="font-serif text-[15px]">B</b>, "Bold (Ctrl+B or **text**)", marks.strong], [<i className="font-serif text-[15px]">I</i>, "Italic (Ctrl+I or *text*)", marks.em],
      [<u className="font-serif text-[15px]">U</u>, "Underline (Ctrl+U)", marks.underline], [<s className="font-serif text-[15px]">S</s>, "Strikethrough (Ctrl+Shift+X)", marks.strike],
      [<Icon d={I.code} />, "Inline code (`code`)", marks.code], [<span className="font-serif text-[15px]">∑</span>, "Inline math, LaTeX ($x^2$)", marks.math], [<Icon d={I.link} />, "Link", link],
      [<span className="font-serif text-[15px]">x²</span>, "Superscript", marks.sup], [<span className="font-serif text-[15px]">x₂</span>, "Subscript", marks.sub],
      [<><span className="font-serif text-[15px]">¹</span> Note</>, "Footnote: adds a numbered note under Notes", insertFootnote]] },
    { label: "Section", tools: [1, 2, 3].map((n) => [<span className="text-[12px] font-semibold">H{n}</span>, `Heading ${n}: make this paragraph a ${"sub".repeat(n - 1)}section (${"#".repeat(n)} space)`, toSection(n)] as Tool) },
    // Only while the cursor is in a table cell.
    { label: "Block", tools: [
      [<Icon d={I.list} />, "Bullet list (- space)", blocks.bullets], [<Icon d={I.olist} />, "Numbered list (1. space)", blocks.numbers],
      [<Icon d={I.quote} />, "Quote (> space)", blocks.quote], [<Icon d={I.block} />, "Code block (```)", blocks.code],
      [<><Icon d={I.image} /> Fig</>, "Figure", figure], [<><Icon d={I.table} /> Table</>, "Table", insertTable], [<><Icon d={I.code} /> Listing</>, "Listing: a captioned code block", insertListing]] },
  ];
  const refs = v ? references(v.state.doc) : [];
  // Shared by the gutter "+" and the "/" menu.
  const insertItems: [string, Command][] = [
    ["Section", insertSection(false)], ["Subsection", insertSection(true)], ["Figure", figure], ["Table", insertTable], ["Listing", insertListing],
    ["Bullet list", blocks.bullets], ["Numbered list", blocks.numbers], ["Quote", blocks.quote], ["Code block", blocks.code], ["Equation", blocks.equation], ["Footnote", insertFootnote], ["Citation", openPick("cite")], ["Cross-reference", openPick("xref")],
    ["Acknowledgements", addAcknowledgements], ["Funding", addStatement("funding", "Funding")],
    ["Competing interests", addStatement("competing-interests", "Competing interests")], ["Data availability", addStatement("data-availability", "Data availability")]];
  // The "+" in the gutter of the line holding the cursor, after the abstract only: what can be added or removed there.
  const plus = v && !author && v.state.selection instanceof TextSelection && inBody(v.state) ? (() => {
    const $from = v.state.selection.$from, line = v.coordsAtPos($from.start()), box = mount.current!.offsetParent!.getBoundingClientRect();
    const items: [string, Command, boolean?][] = [
      ...insertItems,
      ["Remove section", removeSection, true]];
    return { top: (line.top + line.bottom) / 2 - 14 - box.top, left: Math.max(0, v.dom.getBoundingClientRect().left - box.left - 34), items: items.filter(([, cmd]) => can(cmd)) };
  })() : null;
  // "/" menu: items matching what was typed after the slash; the "/word" is deleted before the command runs.
  const slashFrom = v ? slashKey.getState(v.state) : null;
  const slashItems = v && slashFrom != null ? insertItems.filter(([label, cmd]) => label.toLowerCase().includes(v.state.doc.textBetween(slashFrom + 1, v.state.selection.from).toLowerCase()) && can(cmd)) : [];
  const [slashIdx, setSlashIdx] = useState(0);
  const slashAt = v && slashFrom != null && slashItems.length ? (() => {
    const c = v.coordsAtPos(slashFrom), box = mount.current!.offsetParent!.getBoundingClientRect();
    return { top: c.bottom + 4 - box.top, left: c.left - box.left };
  })() : null;
  const slashPick = (cmd: Command) => {
    if (!v || slashFrom == null) return;
    v.dispatch(v.state.tr.delete(slashFrom, v.state.selection.from).setMeta(slashKey, null));
    run(cmd);
  };
  const slashKeys = (e: React.KeyboardEvent) => {
    if (!v || !slashAt) return;
    const i = Math.min(slashIdx, slashItems.length - 1), n = slashItems.length;
    const act = { ArrowDown: () => setSlashIdx((i + 1) % n), ArrowUp: () => setSlashIdx((i + n - 1) % n), Enter: () => slashPick(slashItems[i][1]), Tab: () => slashPick(slashItems[i][1]),
      Escape: () => v.dispatch(v.state.tr.setMeta(slashKey, null)) }[e.key];
    if (act) { e.preventDefault(); e.stopPropagation(); act(); }
  };
  const download = (ext: string, body: string | Blob, type: string) => {
    const title = viewRef.current?.state.doc.child(0).textContent.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 80);
    const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([body], { type })), download: `${title || paper}.${ext}` }); // the title, as people find files
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const sourcePane = () => { const v = viewRef.current; return (
        marked ? (
        <Panel>
          <pre aria-label="RASH HTML source with changes" className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-line bg-bg p-3 font-mono text-xs leading-relaxed">
            {markRuns(marked).map(([k, t], i) => k ? <span key={i} className={k === "ins" ? "rv-ins" : "rv-del"}>{t}</span> : t)}
          </pre>
          <p className="text-xs text-muted">Showing the changes under review. Close the review to edit the HTML again.</p>
        </Panel>
        ) : <>
          <CodeEditor value={source} onChange={onSource} onFocus={() => (sourceFocused.current = true)} onBlur={() => { sourceFocused.current = false; v && setSource(serializeRASH(v.state.doc)); }}
            onFormat={() => v && setSource(serializeRASH(v.state.doc))} />
          <p className="border-t border-line px-3 py-1.5 text-xs text-muted">Live and two-way: edit the HTML here or the paper on the left.</p>
        </>
      ); };

  const panel = (id: PanelId): ReactNode => {
    const v = viewRef.current;
    switch (id) {
      case "outline": return <div className="py-2">
          <ul>
            {items.map((it, i) => (
              <li key={i}>
                <button onClick={() => jump(it)} title={it.id ? `${it.text || it.kind} (#${it.id})` : it.text || it.kind} style={{ paddingLeft: it.depth * 14 + 12 }}
                  className={`mx-1.5 block w-[calc(100%-12px)] truncate rounded py-1.5 pr-3 text-left hover:bg-accent-soft ${it.n ? "text-xs text-muted" : ""} ${it.kind.startsWith("doc-") ? "italic" : ""}`}>
                  <span className="mr-2 inline-block align-[-2px] text-muted">{it.n ? <Icon d={it.kind === "table" ? I.table : it.kind === "listing" ? I.code : I.image} size={13} /> : <span className="font-serif text-[13px] font-semibold">T</span>}</span>
                  {it.n ? `${it.kind === "table" ? "Table" : it.kind === "listing" ? "Listing" : "Figure"} ${it.n}. ${it.text}` : it.text}
                </button>
              </li>
            ))}
          </ul>
      </div>;
      case "files": return <FilesPanel v={v} canEdit={cap.edit} canInsert={can(insertFigure("x", ""))} onUpload={() => pickImage.current?.click()} papers={papers} paper={paper} />;
      case "suggestions": {
        const anns = Object.fromEntries(ydocRef.current?.getMap<Ann>(ANNOTATIONS) ?? []) as Record<string, Ann>;
        const all = v ? cards(v.state.doc, anns) : [], hidden = all.filter((c) => c.resolved).length, shown = filterCards(showResolved ? all : all.filter((c) => !c.resolved), filter, name), open = shown.filter((c) => !c.resolved), active = v ? activeId(v.state) : null;
        const pos = open.findIndex((c) => c.id === active), by1 = filter === "all" ? null : soleAuthor(open), sugIds = open.filter((c) => c.kind === "suggestion").map((c) => c.id);
        const agents = [...new Set(changes.filter((c) => c.kind === "agent").map((c) => c.actor))];
        const humans: Person[] = [...new Set([...changes.filter((c) => c.kind !== "agent").map((c) => c.actor), ...peers.map((p) => p.name), ...all.filter((c) => !c.agent).map((c) => c.by)])].filter((n) => n && n !== name).map((n) => ({ name: n }));
        const people: Person[] = [...humans, ...(agents.length ? agents.map((n) => ({ name: n, agent: true })) : [{ name: "agent", disabled: true, hint: "none connected" }])];
        const go = (id: string) => goTo(id), cmpTip = review?.version ? COMPARE_MSG : undefined;
        const dr = v && draft ? draftRange(v.state) : null, dq = v && dr ? v.state.doc.textBetween(dr.from, dr.to, " ") : "";
        const field = "w-full rounded border border-line bg-bg px-1.5 py-1 text-sm";
        const quote = (t: string) => t.length > 40 ? `${t.slice(0, 40)}…` : t;
        const who = (by: string, at: string, agent: boolean) => <span className="block text-xs text-muted">{by} {agent && <span className="rounded bg-accent-soft px-1 text-[10px] text-accent">agent</span>} · {ago(at)}</span>;
        const send = (id: string, text: string) => cap.edit ? reply(annMap(), name, id, text) : post(API_URL, access, paper, "comments", { parent: id, text }).then((ok) => ok || notify("Could not send the reply"));
        const mine = (by: string) => cap.edit && by === name; // only the author rewrites or deletes their own words
        const own = (id: string, reply = false) => <span className={`inline-flex gap-2 text-xs ${reply ? "ml-2" : ""}`}>
          <button type="button" onClick={() => { setEditText((reply ? anns[id].body.value : all.find((c) => c.id === id)!.text)); setEditing(id); }} className="text-accent hover:underline">Edit</button>
          <button type="button" onClick={() => { if (!blocked() && v && confirm(reply ? "Delete this reply?" : "Delete this comment and its replies?")) { run(removeComment(annMap(), id)); if (editing === id) setEditing(null); } }} className="text-danger hover:underline">Delete</button></span>;
        const editForm = (id: string) => <form className="mt-1 flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (editText.trim()) { editComment(annMap(), id, editText); setEditing(null); } }}>
          <MentionInput autoFocus value={editText} onChange={setEditText} people={people} aria-label="Edit comment" onKeyDown={(e) => { if (e.key === "Escape") setEditing(null); }} className="w-full rounded-md border border-line bg-bg px-2.5 py-2 text-sm" /><button className="px-1 text-sm text-accent hover:underline">Save</button></form>;
        return <Panel>
          <div className="flex shrink-0 items-center gap-1">
            <div className="flex flex-wrap gap-1">{FILTERS.map(([k, label]) => <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)} className={`rounded-md border px-2 py-0.5 text-xs ${filter === k ? "border-accent bg-accent-soft text-accent" : "border-line text-muted hover:text-ink"}`}>{label}</button>)}</div>
            {cap.comment && <button type="button" onClick={startComment} title="Add comment on the selection (Ctrl+Alt+M)" aria-label="Add comment" className="ml-auto rounded px-1.5 text-base leading-none text-muted hover:bg-accent-soft hover:text-ink">+</button>}
          </div>
          {open.length > 0 && <div className="flex shrink-0 items-center gap-1.5 text-xs">
            <Btn aria-label="Previous" title="Previous (Alt+↑)" onClick={() => step(-1)} className="border border-line">↑</Btn>
            <span className="text-muted" aria-live="polite">{pos < 0 ? `${open.length} open` : `${pos + 1} of ${open.length}`}</span>
            <Btn aria-label="Next" title="Next (Alt+↓)" onClick={() => step(1)} className="border border-line">↓</Btn>
            {cap.edit && nSug > 0 && <div className="ml-auto flex gap-1">
              {by1 && sugIds.length ? <><Btn onClick={() => blocked() || run(acceptIds(sugIds))} title={cmpTip} className="text-accent">Accept all by {by1}</Btn><Btn onClick={() => blocked() || run(rejectIds(sugIds))} title={cmpTip} className="text-danger">Reject</Btn></>
                : <><Btn onClick={() => blocked() || run(acceptAll)} title={cmpTip} className="text-accent">Accept all</Btn><Btn onClick={() => blocked() || run(rejectAll)} title={cmpTip} className="text-danger">Reject all</Btn></>}
            </div>}
          </div>}
          <MarginCards view={v} scroller={canvas.current} enabled={mode === "visual"} active={active} draftFrom={dr?.from ?? null}>
          {draft && <li data-card={DRAFT} className="rounded-md border border-accent bg-accent-soft/40 p-2 text-sm" onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); cancelDraft(); } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); postDraft(); } }}>
            <span className="block text-xs text-muted">{draft.kind === "comment" ? "New comment" : "New suggestion"} · {name}</span>
            {draft.kind === "comment" && <q className="my-1 block text-muted">{quote(dq)}</q>}
            {draft.kind === "comment"
              ? <div className="mt-1 flex"><MentionInput textarea autoFocus rows={3} value={draft.text} onChange={(t) => setDraft({ ...draft, text: t })} people={people} aria-label="Comment" placeholder="Write a comment. Type @ to mention someone" className={field} /></div>
              : <textarea autoFocus rows={4} value={draft.text} onChange={(e) => setDraft({ ...draft, text: e.target.value })} aria-label="Replacement text" className={`${field} mt-1`} />}
            {draft.kind === "suggest" && <>
              <p className="mt-1">{dq && <del className="sg-del px-0.5">{quote(dq)}</del>} → {draft.text && <ins className="sg-ins px-0.5">{quote(draft.text)}</ins>}</p>
              <input value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} aria-label="Add a comment" placeholder="Add a comment (optional)" className={`${field} mt-1`} />
            </>}
            <div className="mt-2 flex gap-1">
              <Btn onClick={() => postDraft()} className="bg-brand-purple font-medium text-white hover:!bg-brand-violet">{draft.kind === "comment" ? "Comment" : "Suggest"}</Btn>
              {draft.kind === "suggest" && <Btn onClick={() => postDraft(true)} className="border border-line text-danger">Suggest deletion</Btn>}
              <Btn onClick={cancelDraft} className="text-muted">Cancel</Btn>
            </div>
          </li>}
            {shown.map((g) => (
              <li key={g.id} data-card={g.id} tabIndex={0} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); v?.focus(); } else if (e.key === "Enter" && e.target === e.currentTarget && cap.comment) { e.preventDefault(); setReplyTo(g.id); } }}
                className={`rounded-md border bg-surface p-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-accent ${g.id === active ? "border-accent bg-accent-soft/40" : "border-line"} ${g.resolved ? "opacity-60" : ""}`}>
                {editing === g.id ? editForm(g.id) : <button type="button" onClick={() => go(g.id)} className="block w-full text-left">
                  <span className="block text-xs text-muted">{g.kind === "suggestion" && <b className="mr-1 font-semibold uppercase tracking-wide">{sugKind(g)}</b>}{g.by} {g.agent && <span className="rounded bg-accent-soft px-1 text-[10px] text-accent">agent</span>} · {ago(g.at)}</span>
                  {g.kind === "suggestion"
                    ? <>{g.del && <del className="sg-del px-0.5">{quote(g.del)}</del>}{g.del && g.ins && " → "}{g.ins && <ins className="sg-ins px-0.5">{quote(g.ins)}</ins>}</>
                    : <><q className="text-muted">{quote(g.quote)}</q><span className="block whitespace-pre-wrap">{withMentions(g.text, people)}</span></>}
                </button>}
                {g.replies.map((r) => <div key={r.id} className="mt-2 border-l-2 border-line pl-2">{who(r.creator.name, r.created, r.creator.type === "Software")}{editing === r.id ? editForm(r.id) : <>{withMentions(r.body.value, people)}{mine(r.creator.name) && own(r.id, true)}</>}</div>)}
                {cap.comment && (replyTo === g.id
                  ? <form className="mt-3 flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); const t = replyText.trim(); if (t) { send(g.id, t); setReplyTo(null); setReplyText(""); } }}>
                    <MentionInput autoFocus value={replyText} onChange={setReplyText} people={people} aria-label="Reply" placeholder="Reply, or @ to mention" onKeyDown={(e) => { if (e.key === "Escape") { setReplyTo(null); setReplyText(""); } }} className="w-full rounded-md border border-line bg-bg px-2.5 py-2 text-sm" /><button className="px-1 text-sm text-accent hover:underline">Send</button></form>
                  : <button type="button" onClick={() => { setReplyText(""); setReplyTo(g.id); }} className="mt-2 py-1 text-xs text-muted hover:underline">Reply</button>)}
                {cap.edit && <div className="mt-3 flex gap-2 text-xs">
                  {g.kind === "suggestion"
                    ? <><button type="button" aria-label="Accept" title={cmpTip ?? "Accept"} onClick={() => settle(acceptSuggestion(g.id), g.id)} className={`flex items-center gap-1 rounded-md border border-line px-2 py-1 text-accent hover:bg-accent-soft ${cmpTip ? "opacity-50" : ""}`}>✓<span>Accept</span></button>
                      <button type="button" aria-label="Reject" title={cmpTip ?? "Reject"} onClick={() => settle(rejectSuggestion(g.id), g.id)} className={`flex items-center gap-1 rounded-md border border-line px-2 py-1 text-danger hover:bg-accent-soft ${cmpTip ? "opacity-50" : ""}`}>✕<span>Reject</span></button></>
                    : <><button type="button" title={cmpTip} onClick={() => blocked() || setThread(annMap(), g.id, g.resolved ? "open" : "resolved")} className={`text-accent hover:underline ${cmpTip ? "opacity-50" : ""}`}>{g.resolved ? "Reopen" : "Resolve"}</button>{mine(g.by) && own(g.id)}</>}
                </div>}
              </li>
            ))}
          </MarginCards>
          {!shown.length && !draft && <p className="text-sm text-muted">Nothing to review.</p>}
          {hidden > 0 && <button type="button" onClick={() => setShowResolved(!showResolved)} className="self-start text-xs text-muted hover:underline">{showResolved ? "Hide" : "Show"} {hidden} resolved</button>}
        </Panel>;
      }
      case "details": return <DetailsPanel view={v} canEdit={cap.edit} template={template} />;
      case "agent": return <ChatPanel paper={paper} name={name} access={access} view={v} canEdit={cap.edit} changes={changes} />;
      case "history": {
        const n = review?.spans.length ?? 0, at = Math.min(rvIdx, Math.max(n - 1, 0));
        const go = (k: number) => { if (!v || !review) return; const i = (k + n) % n; setRvIdx(i); v.dispatch(v.state.tr.setSelection(TextSelection.near(v.state.doc.resolve(review.spans[i].from)))); centerOn(v, canvas.current, review.spans[i].from); };
        const authors = [...new Set(changes.map((c) => c.actor))];
        const day = (t: number) => { const d = new Date(t), k = (x: Date) => x.toDateString(), now = new Date(); return k(d) === k(now) ? "Today" : k(d) === k(new Date(now.getTime() - 864e5)) ? "Yesterday" : d.toLocaleDateString([], { day: "numeric", month: "long", year: "numeric" }); };
        const hm = (t: number) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
        const items: { t: number; c?: Change; x?: Version }[] = [
          ...(hFilter === "named" ? [] : changes.filter((c) => (hAuthor === "all" || c.actor === hAuthor) && changeCounts[c.lastId]?.n !== 0).map((c) => ({ t: c.to, c }))),
          ...versions.filter((x) => hAuthor === "all" || x.actor === hAuthor).map((x) => ({ t: x.at, x })),
        ].sort((p, q) => q.t - p.t);
        const text = (m?: Summary, edits = 0) => !m ? `${edits} edit${edits > 1 ? "s" : ""}` : m.n < 0 ? "Created the paper" : [`${m.n} change${m.n > 1 ? "s" : ""}`, m.add || m.del ? `+${m.add} −${m.del} words` : "", m.secs.length ? m.secs.slice(0, 2).join(", ") + (m.secs.length > 2 ? ` +${m.secs.length - 2}` : "") : ""].filter(Boolean).join(" · ");
        const picked = cmpPick.length === 2;
        return (
        <Panel fixed>
          <div className="flex shrink-0 flex-wrap items-center gap-1.5 text-sm">
            <select value={hFilter} onChange={(e) => setHFilter(e.target.value as "all" | "named")} aria-label="Show" className="rounded-md border border-line bg-bg px-2 py-1">
              <option value="all">All changes</option><option value="named">Named versions</option>
            </select>
            <select value={hAuthor} onChange={(e) => setHAuthor(e.target.value)} aria-label="Author" className="min-w-0 rounded-md border border-line bg-bg px-2 py-1">
              <option value="all">Everyone</option>{[...new Set([...authors, ...versions.map((x) => x.actor)])].map((a) => <option key={a}>{a}</option>)}
            </select>
            <div className="flex-1" />
            <Btn className="border border-line" onClick={() => setNaming(!naming)} aria-expanded={naming}>Name this version</Btn>
          </div>
          {naming && (
            <form onSubmit={(e) => { e.preventDefault(); void saveVersion().then(() => setNaming(false)); }} className="flex shrink-0 flex-wrap gap-1.5">
              <input value={vlabel} onChange={(e) => setVlabel(e.target.value)} maxLength={80} aria-label="Version name" placeholder="Version name" className="min-w-0 flex-1 rounded-md border border-line bg-bg px-2 py-1 text-sm" />
              <Btn type="submit" disabled={!vlabel.trim() || saving} className="bg-brand-purple font-medium text-white hover:!bg-brand-violet">Save</Btn>
              <textarea value={vnotes} onChange={(e) => setVnotes(e.target.value)} maxLength={500} rows={2} aria-label="Changelog" placeholder="What changed? Collaborators see this (optional)" className="w-full rounded-md border border-line bg-bg px-2 py-1 text-sm" />
            </form>
          )}
          {vnote && <p className={`text-xs ${vnote.startsWith("Saved") ? "text-muted" : "text-red-700"}`} role="status">{vnote}</p>}
          {cnote && <p className="shrink-0 text-xs text-muted" role="status">{cnote}</p>}
          {picked && <Btn className="shrink-0 self-start border border-line" onClick={() => void compareRange()}>Compare the 2 selected</Btn>}
          <Scroll>
            <ul>
              {items.map((it, i) => {
                const head = i === 0 || day(items[i - 1].t) !== day(it.t) ? <li key={`d${it.t}`} className="sticky top-0 bg-bg px-1 pt-2 text-xs font-semibold uppercase tracking-wide text-muted">{day(it.t)}</li> : null;
                if (it.x) {
                  const x = it.x, on = !!review?.version && activeVer === x.id;
                  return [head, (
                    <li key={`v${x.id}`} className="border-b border-line">
                      <button onClick={() => void compare(x)} aria-pressed={on} title="Mark what changed since this version in the page"
                        className={`grid w-full grid-cols-[auto_1fr_auto] items-baseline gap-x-2 px-1 py-2 text-left hover:bg-accent-soft ${on ? "bg-accent-soft" : ""}`}>
                        <span aria-hidden className="text-sm">🏷</span>
                        <span className="truncate font-semibold" title={x.label}>{x.label}</span>
                        <time dateTime={new Date(x.at).toISOString()} title={new Date(x.at).toLocaleString()} className="text-xs text-muted">{hm(x.at)}</time>
                        <span className="col-start-2 text-xs text-muted">Named version · {x.actor}</span>
                      </button>
                    </li>)];
                }
                const c = it.c!, on = activeRow === c.lastId, m = changeCounts[c.lastId];
                return [head, (
                  <li key={c.lastId} className={`flex items-start border-b border-line ${on ? "bg-accent-soft" : ""}`}>
                    <input type="checkbox" aria-label="Select to compare two points" checked={cmpPick.includes(c.lastId)} disabled={!cmpPick.includes(c.lastId) && picked} onChange={() => setCmpPick((p) => p.includes(c.lastId) ? p.filter((y) => y !== c.lastId) : [...p, c.lastId])} className="mx-1.5 mt-3.5" />
                    <button onClick={() => void openRow(c)} aria-pressed={on} title="Mark what changed since this point in the page"
                      className="grid min-w-0 flex-1 grid-cols-[auto_1fr_auto] items-baseline gap-x-2 py-2 pr-1 text-left hover:bg-accent-soft">
                      <span aria-hidden className="size-2.5 rounded-full" style={{ background: colorFor(c.actor) }} />
                      <span className={`truncate font-medium ${c.kind === "agent" ? "text-remote-ink" : ""}`}>{c.kind === "agent" ? "🤖 " : ""}{c.actor}</span>
                      <time dateTime={new Date(c.to).toISOString()} title={new Date(c.to).toLocaleString()} className="text-xs text-muted">{hm(c.to)}</time>
                      <span className="col-start-2 col-span-2 text-xs text-muted" title={`${c.edits} edit${c.edits > 1 ? "s" : ""} stored`}>{text(m, c.edits)}</span>
                    </button>
                  </li>)];
              })}
              {!items.length && <li className="py-2 text-xs text-muted">{hFilter === "named" ? "No named versions yet. Name one before big changes, then come back to see what changed since." : "No changes yet."}</li>}
            </ul>
          </Scroll>
          {review && v && <ReviewControls review={review} view={v} at={at} n={n} go={go} inRow={false} onRestore={() => restore(v)} onDone={() => setActiveRow(null)} />}
        </Panel>
      );
      }
      case "references": return <References view={v} run={run} can={can} />;
    }
  };

  const pending = review ? review.spans.length : 0;
  const suggesting = !!v && suggestState(v.state).on, nSug = v ? suggestionList(v.state.doc).length : 0, nCards = v ? cards(v.state.doc, Object.fromEntries(ydocRef.current?.getMap<Ann>(ANNOTATIONS) ?? []) as Record<string, Ann>).filter((c) => !c.resolved).length : 0;
  const tabs: RailTab[] = [
    { id: "history", label: "History", icon: <Icon d={I.review} size={18} />, badge: pending },
    { id: "suggestions", label: "Comments", icon: <Icon d={I.suggest} size={18} />, badge: nCards },
    { id: "references", label: "References", icon: <Icon d={I.quoteMark} size={18} /> },
    { id: "agent", label: "Agent", icon: <Icon d={I.chat} size={18} /> },
    { id: "details", label: "Details", icon: <Icon d={I.details} size={18} /> },
    { id: "outline", label: "Outline", icon: <Icon d={I.outline} size={18} /> },
    { id: "files", label: "Files", icon: <Icon d={I.file} size={18} /> },
  ];
  // A panel opens on the rail that holds it; below lg the left rail is hidden, so its panels open on the right one.
  const openPanel = (id: PanelId) => { const s = layout.left.includes(id) && matchMedia("(min-width: 1024px)").matches ? "left" : "right"; patch({ active: { ...layout.active, [s]: id }, closed: { ...layout.closed, [s]: false } }); };
  const act = v ? activeId(v.state) : null;
  useEffect(() => { // a highlight was clicked: show its card
    if (!act) return;
    openPanel("suggestions");
    requestAnimationFrame(() => { const c = document.querySelector(`[data-card="${CSS.escape(act)}"]`); if (c && !c.closest("[data-rail]")) c.scrollIntoView({ block: "nearest" }); }); // the margin rail reveals its own card
  }, [act]); // eslint-disable-line react-hooks/exhaustive-deps
  const cmds: Cmd[] = v && palette ? [
    // Toolbar titles read "Bold (Ctrl+B or **text**)": split the shortcut off so the palette teaches it.
    ...TB.flatMap(({ label, tools }) => tools.map(([, title, cmd]): Cmd => {
      const m = title.match(/^(.*?) \((.*)\)$/);
      return { group: label || "Edit", label: m ? m[1] : title, hint: m?.[2], run: () => run(cmd) };
    })),
    ...insertItems.filter(([, cmd]) => can(cmd)).map(([label, cmd]): Cmd => ({ group: "Insert", label, hint: "/", run: () => run(cmd) })),
    ...items.map((it): Cmd => ({ group: "Go to", label: it.n ? `${it.kind === "table" ? "Table" : it.kind === "listing" ? "Listing" : "Figure"} ${it.n}. ${it.text}` : it.text, run: () => jump(it) })),
    ...tabs.map((t): Cmd => ({ group: "Panel", label: `Open ${t.label}`, run: () => openPanel(t.id) })),
    { group: "View", label: "Document: write in the paginated page", run: () => setView("visual") },
    { group: "View", label: "Split: page and HTML code", run: () => setView("split") },
    ...(cap.comment ? [{ group: "Suggest", label: "Add comment", hint: "Ctrl+Alt+M", run: startComment }] : []),
    ...(cap.edit ? [{ group: "Suggest", label: suggesting ? "Switch to Editing" : "Switch to Suggesting", hint: "Ctrl+Alt+S", run: toggleSug }] : []),
    ...(cap.comment ? [{ group: "Suggest", label: "Suggest replacement for the selection", run: () => startSuggest() }] : []),
    { group: "Insert", label: "Cite references", hint: "Ctrl+Alt+C", run: () => setPick("cite") },
    { group: "Insert", label: "Cross-reference", hint: "Ctrl+Alt+R", run: () => setPick("xref") },
    { group: "Help", label: "Keyboard shortcuts", run: () => setKeys(true) },
    { group: "Help", label: "Report an issue", run: () => { location.href = reportIssueHref(location.href); } },
    { group: "Export", label: "Export…", run: () => setExporting(true) },
  ] : [];

  // Figure, table or listing holding the cursor: its properties float next to it instead of sitting in a far panel.
  const figOf = (st: EditorState) => {
    const sel = st.selection, $f = sel.$from;
    for (let d = $f.depth; d > 0; d--) if ($f.node(d).type.name === "figure") return { node: $f.node(d), pos: $f.before(d) };
    return sel instanceof NodeSelection && sel.node.type.name === "figure" ? { node: sel.node, pos: sel.from } : null;
  };
  const fig = v && !author ? figOf(v.state) : null;
  const figAt = v && fig ? (() => {
    const el = v.nodeDOM(fig.pos) as HTMLElement | null;
    if (!el?.getBoundingClientRect || !mount.current?.offsetParent) return null;
    const r = el.getBoundingClientRect(), box = mount.current.offsetParent.getBoundingClientRect();
    return { top: r.top - box.top - 46, left: Math.max(8, r.right - box.left - 300) };
  })() : null;
  // A citation "[n]" under the cursor: change which reference it points to, or remove it.
  const cite = v && !author && !fig ? (() => {
    const $f = v.state.selection.$from, link = v.state.schema.marks.link;
    const mk = [...$f.marks(), ...($f.nodeAfter?.marks ?? [])].find((m) => m.type === link && String(m.attrs.href).startsWith("#"));
    const id = mk && String(mk.attrs.href).slice(1), ref = refs.find((r) => r.id === id), targets = xrefTargets(v.state.doc), xt = !ref && targets.find((t) => t.id === id);
    if (!mk || !(ref || xt)) return null; // a link to a reference is a citation, to a figure, table or section a cross-reference
    let from = $f.pos, to = $f.pos;
    $f.parent.forEach((c, o) => { const a = $f.start() + o, b = a + c.nodeSize; if (c.isText && mk.isInSet(c.marks) && a <= $f.pos && $f.pos <= b) { from = a; to = b; } });
    const c = v.coordsAtPos(from), box = mount.current?.offsetParent?.getBoundingClientRect();
    return box ? { from, to, ref, targets, xt: xt || null, top: c.top - box.top - 46, left: Math.max(8, c.left - box.left - 8) } : null;
  })() : null;


  const resolvedIds = Object.values(Object.fromEntries(ydocRef.current?.getMap<Ann>(ANNOTATIONS) ?? []) as Record<string, Ann>).filter((a) => a["writ:status"] === "resolved" && a.motivation !== "replying" && /^[\w-]+$/.test(a.id)).map((a) => a.id);
  return (
    <div className="grid h-dvh grid-cols-[minmax(0,1fr)] grid-rows-[auto_auto_minmax(0,1fr)_auto] bg-bg text-ink"
      style={{ "--sb-left": `${dockWidth(layout, "left")}px`, "--sb-right": `${dockWidth(layout, "right")}px`, "--sb-right-md": `${dockWidth(layout, "right")}px` } as React.CSSProperties}>
      {resolvedIds.length > 0 && <style>{resolvedIds.map((i) => `.ProseMirror span[data-comment="${i}"]{background:none;cursor:auto}.ProseMirror figure[data-comment~="${i}"]{box-shadow:none}`).join("")}</style>}
      <header className="no-print flex items-center gap-2 border-b border-line bg-surface py-2 pl-4 pr-4 lg:pl-0">
        <Link href="/" aria-label="Writ home" title="Writ home" className="grid size-7 shrink-0 place-items-center rounded-md lg:ml-[18px] lg:mr-[10px] bg-accent font-display text-sm font-bold text-white">W</Link>
        {crumb && <span className="min-w-0 flex-1 truncate text-sm font-medium" title={[crumb[0] || "Untitled", crumb[1]].filter(Boolean).join(" / ")}>{crumb[0] || "Untitled"}{crumb[1] && <span className="font-normal text-muted max-lg:hidden"> / {crumb[1]}</span>}</span>}
        {/* Online is the normal state and stays silent; only a problem is announced. */}
        <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted" role="status">
          {status !== "online" && <><span className={`size-2 rounded-full ${status === "connecting" ? "bg-amber-400" : "bg-danger"}`} />{status === "connecting" ? "Connecting…" : "Offline: is the server running?"}</>}
        </span>
        <ul className="flex shrink-0 items-center gap-1.5" aria-label="People here">
          {peers.filter((p) => p.name !== name).map((p, i) => ( // your own initial is the account menu at the far right
            <li key={i} className="hidden size-6 shrink-0 select-none place-items-center rounded-full text-[11px] font-semibold uppercase text-white sm:grid" style={{ background: p.color }}
              title={p.name} aria-label={p.name}>{[...p.name][0] ?? "?"}</li>
          ))}
        </ul>
        <button type="button" onClick={() => setPalette(true)} title="Search every action (Ctrl+K)" className="flex h-8 shrink-0 items-center gap-2 whitespace-nowrap rounded-md border border-line px-2.5 text-[13px] text-muted hover:bg-accent-soft hover:text-ink max-sm:hidden">
          <Icon d={I.search} /><span className="max-xl:hidden">Search</span> <kbd className="rounded border border-line px-1 font-mono text-[11px] max-xl:hidden">Ctrl K</kbd>
        </button>
        <a suppressHydrationWarning href={reportIssueHref(typeof location === "undefined" ? "" : location.href)} aria-label="Report an issue" title="Report an issue" className="max-xl:hidden grid size-8 shrink-0 place-items-center rounded-md border border-line text-[13px] text-muted hover:bg-accent-soft hover:text-ink max-sm:hidden">!</a>
        <ThemeToggle className="max-sm:hidden" />
        <button type="button" onClick={() => setKeys(true)} aria-label="Keyboard shortcuts" title="Keyboard shortcuts" className="max-xl:hidden grid size-8 shrink-0 place-items-center rounded-md border border-line text-[13px] text-muted hover:bg-accent-soft hover:text-ink max-sm:hidden">?</button>
        <div role="group" aria-label="View" className="flex shrink-0 rounded-md border border-line p-0.5 text-[13px] max-sm:hidden">
          {([["visual", "Document", "Write in the paginated document"], ["split", "Split", "The document beside its RASH HTML code"]] as const).map(([m, label, tip]) => {
            const on = mode === m;
            return <button key={m} type="button" aria-pressed={on} title={tip} onClick={() => setView(m)}
              className={`rounded px-2.5 py-1 ${on ? "bg-accent-soft font-medium text-accent" : "text-muted hover:text-ink"}`}>{label}</button>;
          })}
        </div>
        <button type="button" onClick={() => setSharing(true)} title="Share this paper" className="flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-line px-2.5 text-[13px] hover:bg-accent-soft"><Icon d={I.share} /> <span className="max-sm:hidden">Share</span></button>
        <Btn title="Export" disabled={!v} onClick={() => setExporting(true)} className="flex h-8 items-center gap-1.5 bg-brand-purple text-[13px] font-medium text-white hover:!bg-brand-violet"><Icon d={I.download} /> <span className="max-sm:hidden">Export…</span></Btn>
        <Menu title="Account" label={<span className="grid size-6 place-items-center rounded-full bg-accent-soft text-[11px] font-semibold uppercase text-accent">{[...name][0]}</span>}>
          <p className="truncate px-3 py-1.5 text-xs text-muted">{name}</p>
          <MenuItem onClick={() => { const f = Object.assign(document.createElement("form"), { method: "post", action: "/logout" }); document.body.append(f); f.submit(); }}>Sign out</MenuItem>
        </Menu>
      </header>

      <nav className="no-print flex flex-wrap max-md:flex-nowrap max-md:overflow-x-auto max-md:[scrollbar-width:none] items-center gap-2 border-b border-line bg-surface py-2 pl-[52px] pr-4 lg:px-16" aria-label="Formatting" title="Click into the page to format text">
        {TB.map(({ label, tools }, i) => (
          <div key={i} className="flex items-center gap-1.5">
            <div className="tb-group">
              {tools.map(([icon, title, cmd], j) => (
                <Btn key={j} title={title} aria-label={title} disabled={!can(cmd)} onMouseDown={(e) => { e.preventDefault(); run(cmd); }}
                  className="flex h-7 min-w-7 items-center justify-center gap-1.5 !px-1.5 text-[13px] text-ink/75 hover:text-ink">{icon}</Btn>
              ))}
              {label === "Inline" && (
                <>
                <Btn title="Cite references (Ctrl+Alt+C)" aria-label="Cite references" disabled={!refs.length || !v || !can(insertCite("x", ""))} onMouseDown={(e) => { e.preventDefault(); setPick("cite"); }}
                  className="flex h-7 items-center gap-1.5 !px-2 text-[13px] text-ink/75 hover:text-ink"><Icon d={I.quoteMark} /> Cite</Btn>
                <Btn title="Cross-reference a figure, table or section (Ctrl+Alt+R)" aria-label="Cross-reference" disabled={!v || !can(insertCite("x", "")) || !xrefTargets(v.state.doc).length} onMouseDown={(e) => { e.preventDefault(); setPick("xref"); }}
                  className="flex h-7 items-center gap-1.5 !px-2 text-[13px] text-ink/75 hover:text-ink"><Icon d={I.link} /> Ref</Btn>
                </>
              )}
            </div>
          </div>
        ))}
        {cap.edit && <button type="button" aria-pressed={suggesting} onMouseDown={(e) => { e.preventDefault(); toggleSug(); }} title={review?.version ? COMPARE_MSG : "Suggest changes instead of editing directly (Ctrl+Alt+S)"}
          className={`ml-auto flex h-[34px] shrink-0 items-center gap-1.5 rounded-md border px-2.5 text-[13px] ${suggesting ? "border-accent bg-accent text-white" : "border-line text-muted hover:text-ink"} ${review?.version ? "opacity-60" : ""}`}><Icon d={I.suggest} size={14} />Suggestion</button>}
      </nav>
      <input ref={pickImage} type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden aria-label="Image file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) uploadImage(f); }} />
      {exporting && v && <ExportDialog current={template} rash={serializeRASH(v.state.doc)} paper={paper} api={API_URL} access={access} download={download} onClose={() => { setExporting(false); v.focus(); }} />}
      {sharing && <SharePaper paper={paper} title={crumb?.[0] ?? ""} code={access} name={name} onClose={() => setSharing(false)} />}
      {pick && v && <RefPicker key={pick} title={pick === "cite" ? "Cite references" : "Cross-reference"} multi={pick === "cite"} onClose={() => { setPick(null); v.focus(); }}
        items={pick === "cite" ? refs.filter((r, i) => refs.findIndex((x) => x.text === r.text) === i).map((r) => ({ key: r.id, label: `[${r.n}]`, text: r.text })) : xrefTargets(v.state.doc).map((t) => ({ key: String(t.pos), label: t.label, text: t.text }))}
        onPick={(keys) => run(pick === "cite" ? insertCites(keys, "numeric") : (() => { const t = xrefTargets(v.state.doc).find((x) => String(x.pos) === keys[0])!; return insertXref(t, t.label); })())} />}
      {keys && <ShortcutsHelp onClose={() => { setKeys(false); v?.focus(); }} />}
      {palette && <Palette commands={cmds} onClose={() => { setPalette(false); v?.focus(); }} />}

      <main className="grid min-h-0 grid-cols-1 md:grid-rows-[minmax(0,1fr)] max-md:overflow-auto md:grid-cols-[minmax(0,1fr)_var(--sb-right)] lg:grid-cols-[var(--sb-left)_minmax(0,1fr)_var(--sb-right)]">
        <RailDock side="left" layout={layout} patch={patch} move={move} render={panel} tabs={tabs} />

        <div className="flex min-h-0 min-w-0 max-md:flex-col">
        <section ref={canvas} className="min-h-0 min-w-0 flex-1 overflow-auto bg-bg px-4 pb-32 pt-10 max-md:overflow-visible">
          {hint && (
            <div role="note" className="mx-auto mb-4 flex max-w-[1000px] items-center gap-3 rounded-lg border border-line bg-surface px-4 py-2.5 text-sm">
              <span className="flex-1">New here? Type <kbd className="rounded border border-line px-1.5 font-mono text-xs">/</kbd> in the page to insert a section, figure or table, and press <kbd className="rounded border border-line px-1.5 font-mono text-xs">Ctrl K</kbd> to search every action.</span>
              <button onClick={() => { setHint(false); store.set("writeditor:hint", "1"); }} className="rounded-md px-2.5 py-1 font-medium text-accent hover:bg-accent-soft">Got it</button>
            </div>
          )}
          <ModeBar suggesting={suggesting} edit={cap.edit} comment={cap.comment} onBack={toggleSug} />
          <div onKeyDownCapture={slashKeys} onContextMenu={contextMenu} onClick={clickChange} style={sheetStyle} {...pageData} data-page-off={web ? "" : undefined} data-chips={web ? undefined : "above"} className="relative mx-auto shadow-md shadow-brand-purple/10">
            {chips.length > 0 && <div role="toolbar" aria-label="Add to the title block" className="no-print absolute right-3 top-2 z-10 flex flex-wrap justify-end gap-1.5 text-xs">
              {chips.map(([label, go]) => <button key={label} type="button" onClick={go} className="rounded-full border border-dashed border-accent/40 bg-surface/80 px-2.5 py-0.5 text-accent hover:border-solid hover:bg-accent-soft">{label}</button>)}
            </div>}
            <style>{`@scope {${screenCss(STYLES[look])}${pg.rest ? `.ProseMirror.paper-pdf{column-count:${pg.rest.columns};column-gap:${pg.rest.gap}mm}.ProseMirror.paper-pdf .pg-span{column-span:all;margin-left:${pg.first?.strip ?? 0}mm}.ProseMirror.paper-pdf .page-gap{column-span:all}` : ""}}`}</style>{/* @scope: this sheet only. Its heading counters would otherwise reach the PDF preview, whose pages use the same .paper-pdf class, and restart the numbers on every page */}<article ref={mount} className="paper" />
            {v && review && tip && tip.i < review.spans.length && (() => {
              const { before, after } = changeText(v.state, review.spans[tip.i]);
              return (
                <div role="dialog" aria-label="Change details" style={{ left: tip.x, top: tip.y }} className="no-print absolute z-30 w-[300px] max-w-[90%] rounded-xl border border-line bg-surface p-3 text-sm shadow-xl">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">{review.version ? review.actor : <>{review.agent ? "🤖 " : ""}{review.actor}</>}</span>
                    <button aria-label="Close" onClick={() => setTip(null)} className="text-muted hover:text-ink">×</button>
                  </div>
                  <p className="mt-2 leading-relaxed">
                    {before && <del className="rv-del">{before}</del>}{before && after && " "}{after && <ins className="rv-ins no-underline">{after}</ins>}
                  </p>
                  <p className="mt-1 text-xs text-muted">{before && after ? "Replaced" : before ? "Deleted" : "Inserted"}</p>
                  {/* People's edits are accepted as they happen. An agent's must be accepted or rejected by hand. */}
                  {review.agent && !review.version && cap.edit && (
                    <div className="mt-2 flex gap-1.5">
                      <Btn onClick={() => { v.dispatch(acceptChange(v.state, tip.i)); setTip(null); }} className="bg-brand-purple font-medium text-white hover:!bg-brand-violet">Accept</Btn>
                      <Btn onClick={() => { v.dispatch(rejectChange(v.state, tip.i)); setTip(null); }} className="border border-line text-danger">Reject</Btn>
                    </div>
                  )}
                </div>
              );
            })()}
            {v && fig && figAt && (() => {
              const kind = ({ table: "Table", code_block: "Listing" } as Record<string, string>)[fig.node.firstChild!.type.name] ?? "Figure", isImg = fig.node.firstChild!.type.name === "image";
              // the figure where it is now (`at`: 0 the figure, 1 its image): a co-author's edit above can move it before this re-renders
              const set = (at: 0 | 1, key: string, val: string | null) => { const f = figOf(v.state); if (f) v.dispatch(v.state.tr.setNodeAttribute(f.pos + at, key, val)); };
              return (
                <div role="group" aria-label={`${kind} properties`} style={figAt} className="no-print absolute z-20 flex w-[300px] items-center gap-2 rounded-xl border border-line bg-surface p-2 text-xs shadow-xl">
                  <span className="font-semibold">{kind}</span>
                  <label className="flex min-w-0 flex-1 items-center gap-1 text-muted">id
                    <input value={fig.node.attrs.id ?? ""} placeholder="fig-name" onChange={(e) => set(0, "id", e.target.value.replace(/[^\w:.-]/g, "-") || null)}
                      title="Cross-reference id: link to it from the text" className="h-7 min-w-0 flex-1 rounded border border-line bg-bg px-1.5 text-ink" />
                  </label>
                  {isImg && <label className="flex min-w-0 flex-1 items-center gap-1 text-muted">alt
                    <input value={fig.node.firstChild!.attrs.alt} placeholder="describe" onChange={(e) => set(1, "alt", e.target.value)}
                      title="Alt text for screen readers" className="min-w-0 flex-1 rounded border border-line bg-bg px-1.5 py-1 text-ink" />
                  </label>}
                  <button type="button" onMouseDown={(e) => { e.preventDefault(); run(removeFloat); }} aria-label={`Remove ${kind.toLowerCase()}`} title={`Remove ${kind.toLowerCase()}`} className="grid size-7 shrink-0 place-items-center rounded text-danger hover:bg-accent-soft">🗑</button>
                </div>
              );
            })()}
            {v && fig && cap.edit && <FigureResize view={v} figPos={fig.pos} figNode={fig.node} anchor={mount} />}
            {v && cite && (
              <div role="group" aria-label="Citation properties" style={{ top: cite.top, left: cite.left }} className="no-print absolute z-20 flex max-w-[340px] items-center gap-2 rounded-xl border border-line bg-surface p-2 text-xs shadow-xl">
                <span className="font-semibold">{cite.xt ? "Refers to" : "Cites"}</span>
                {cite.xt ? (
                  <select value={cite.xt.pos} aria-label="Target" onChange={(e) => {
                    const t = cite.targets.find((x) => x.pos === Number(e.target.value))!;
                    v.dispatch(setXref(v.state.tr, t, t.label, cite.from, cite.to));
                  }} className="min-w-0 flex-1 rounded border border-line bg-bg px-1.5 py-1 text-ink">
                    {cite.targets.map((t) => <option key={t.pos} value={t.pos}>{t.label}: {t.text.slice(0, 40)}</option>)}
                  </select>
                ) : (
                <select value={cite.ref!.id} aria-label="Reference" onChange={(e) => {
                  const r = refs.find((x) => x.id === e.target.value)!, link = v.state.schema.marks.link;
                  v.dispatch(v.state.tr.replaceWith(cite.from, cite.to, v.state.schema.text(citeLabel(r, "numeric"), [link.create({ href: `#${r.id}` })])));
                }} className="min-w-0 flex-1 rounded border border-line bg-bg px-1.5 py-1 text-ink">
                  {refs.map((r, k) => <option key={`${k}${r.id}`} value={r.id}>[{r.n}] {r.text.slice(0, 40)}</option>)}
                </select>
                )}
                <button type="button" onMouseDown={(e) => { e.preventDefault(); v.dispatch(v.state.tr.delete(cite.from, cite.to)); v.focus(); }} aria-label={cite.xt ? "Remove cross-reference" : "Remove citation"} title={cite.xt ? "Remove cross-reference" : "Remove citation"} className="grid size-7 shrink-0 place-items-center rounded text-danger hover:bg-accent-soft">🗑</button>
              </div>
            )}
            {plus && plus.items.length > 0 && (
              <div className="no-print absolute z-10" style={{ top: plus.top, left: plus.left }}>
                <Menu plain label={<span className="text-base leading-none">+</span>} title="Add here">
                  {plus.items.map(([label, cmd, danger]) => <MenuItem key={label} danger={danger} onClick={() => run(cmd)}>{label}</MenuItem>)}
                </Menu>
              </div>
            )}
            <EditorMenu view={v} cap={cap} comparing={!!review?.version} menu={ctx} close={() => setCtx(null)} actions={menuActions} send={(path, body) => post(API_URL, access, paper, path, body)}
              table={can(tables.addRow) ? tableTools.map(([, title, cmd]) => ({ label: title, run: () => run(cmd), danger: title.startsWith("Delete") })) : []} />
            <SelectionBar view={v} canComment={cap.comment && !review?.version}menuOpen={!!ctx} onComment={startComment} />
            <SuggestionPopover view={v} cap={cap} onReply={(id) => menuActions.reply(id)} onSettle={(id, ok) => (ok ? menuActions.accept : menuActions.reject)(id)} />
            {slashAt && (
              <div role="listbox" aria-label="Insert" className="no-print absolute z-20 flex max-h-72 w-52 flex-col overflow-auto rounded-xl border border-line bg-surface p-1 text-sm shadow-xl" style={slashAt}>
                {slashItems.map(([label, cmd], i) => (
                  <button key={label} type="button" role="option" aria-selected={i === Math.min(slashIdx, slashItems.length - 1)} onMouseDown={(e) => { e.preventDefault(); slashPick(cmd); }}
                    className={`rounded-lg px-3 py-1.5 text-left ${i === Math.min(slashIdx, slashItems.length - 1) ? "bg-accent-soft" : ""}`}>{label}</button>
                ))}
              </div>
            )}
            {review?.agent && v && !panelOpen && (
              <div role="status" className="no-print sticky bottom-4 mx-6 mb-4 flex items-center gap-2.5 rounded-lg bg-bg px-4 py-2.5 text-sm sm:mx-10">
                <span className="size-2 rounded-full bg-brand-teal" />
                <span className="flex-1 truncate text-ink/80">{review.version ? `${review.actor}:` : `${review.actor} edited`} {changeCount(review)}</span>
                <button onClick={() => { v.dispatch(acceptReview(v.state)); v.focus(); }} className="font-semibold text-green-700 hover:underline">{review.version ? "Close" : "Accept"}</button>
                <button onClick={() => restore(v)} className="font-semibold text-muted hover:underline">{review.revert ? "Revert" : "Reject"}</button>
              </div>
            )}
          </div>
        </section>
        {mode === "split" && (
          <div ref={splitRef} style={{ "--split": splitW ? `${splitW}px` : undefined } as React.CSSProperties} className="relative flex min-h-0 min-w-0 flex-col border-line bg-surface md:w-[var(--split,45%)] md:border-l">
            <div role="separator" aria-orientation="vertical" aria-label="Resize code pane" aria-valuenow={splitW ?? 0} tabIndex={0} className="absolute inset-y-0 -left-[3px] z-10 hidden w-1.5 cursor-col-resize touch-none hover:bg-accent/30 focus-visible:bg-accent/40 md:block"
              onPointerDown={(e) => { const x0 = e.clientX, w0 = splitRef.current!.offsetWidth; e.currentTarget.setPointerCapture(e.pointerId); e.currentTarget.onpointermove = (m) => m.buttons && setSplitW(Math.min(900, Math.max(300, w0 + x0 - m.clientX))); }}
              onKeyDown={(e) => { if (e.key === "ArrowLeft" || e.key === "ArrowRight") setSplitW(Math.min(900, Math.max(300, (splitRef.current?.offsetWidth ?? 500) + (e.key === "ArrowLeft" ? 24 : -24)))); }} />
            {sourcePane()}
          </div>
        )}
        </div>

        {review && !review.agent && v && !panelOpen && (
          <div role="status" style={{ right: "calc(var(--sb-right) + 1rem)" }} className="no-print fixed bottom-10 z-20 flex items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-sm shadow-lg">
            <span className="size-2 rounded-full bg-remote-ink" />
            <span>{review.version ? `${review.actor}:` : `${review.actor} edited`} {changeCount(review)}</span>
            <button aria-label="Dismiss" onClick={() => { v.dispatch(acceptReview(v.state)); }} className="text-muted hover:text-ink">×</button>
          </div>
        )}
        <RailDock side="right" layout={layout} patch={patch} move={move} render={panel} tabs={tabs} />
      </main>
      <footer className="no-print flex items-center gap-3 border-t border-line bg-surface px-4 py-1 text-xs text-muted" role="status">
        <WordCount doc={v?.state.doc} ydoc={ydocRef.current} canEdit={cap.edit} />
        <span className="max-sm:hidden">{(n => `${n} figure${n === 1 ? "" : "s"} and tables`)(items.filter((i) => i.n).length)}</span>
        {pending > 0 && <span className="font-medium text-accent">{pending} to review</span>}

        <div role="group" aria-label="Paper style and zoom" className="ml-auto flex items-center gap-1">
          {shown.length > 1 && <><label className="flex items-center gap-1">Style<select value={template} onChange={(e) => pickLook(e.target.value as Look)} aria-label="Paper style" title="Paper style: how the page, preview and exports look" className="h-6 rounded-md bg-transparent px-1 text-ink hover:bg-accent-soft">
            {(shown.includes(template) ? shown : [...shown, template]).map((id) => STYLES[id]).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select></label>
          <span className="mx-1 h-4 w-px bg-line" /></>}
          <button type="button" onClick={() => zoomBy(-10)} disabled={zoom <= 50} aria-label="Zoom out" title="Zoom out" className="grid size-6 place-items-center rounded-md hover:bg-accent-soft disabled:opacity-40">−</button>
          <button type="button" onClick={() => setZoom(100)} title="Reset zoom" className="w-11 rounded-md py-0.5 tabular-nums hover:bg-accent-soft">{zoom}%</button>
          <button type="button" onClick={() => zoomBy(10)} disabled={zoom >= 200} aria-label="Zoom in" title="Zoom in" className="grid size-6 place-items-center rounded-md hover:bg-accent-soft disabled:opacity-40">+</button>
        </div>
        <span aria-live="polite">{unsynced > 0 ? (status === "online" ? "Saving…" : "Not saved yet: offline") : "Saved"}</span>
      </footer>
    </div>
  );
}

/** Edits the selected author. Each field writes straight to the node, so it syncs and is attributed like any other edit. */

/** Candidates come from a pasted/uploaded .bib or a DOI lookup; each is added once. */



type Tool = [ReactNode, string, Command];

// Stroke icons (Lucide-style paths, 24px grid).
const I = {
  chat: "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z",
  outline: "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01",
  file: "M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6",
  suggest: "M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z",
  review: "M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z",
  spark: "m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9zM19 16v4M17 18h4",
  details: "M4 6h16M4 12h16M4 18h10",
  undo: "M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11",
  redo: "m15 14 5-5-5-5M20 9H9.5a5.5 5.5 0 0 0 0 11H13",
  code: "m16 18 6-6-6-6M8 6l-6 6 6 6",
  link: "M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71",
  list: "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01",
  olist: "M10 6h11M10 12h11M10 18h11M4 6h1v4M4 10h2M6 18H4c0-1 2-2 2-3s-1-1.5-2-1",
  quote: "M17 6H3M21 12H8M21 18H8M3 12v6",
  block: "M4 4h16v16H4zM9 9l-2 3 2 3M15 9l2 3-2 3",
  quoteMark: "M3 21c3 0 7-1 7-8V5H3v7h4c0 4-2 6-4 6zM14 21c3 0 7-1 7-8V5h-7v7h4c0 4-2 6-4 6z",
  image: "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM9 7a2 2 0 1 0 0 4 2 2 0 1 0 0-4zM21 15l-3.09-3.09a2 2 0 0 0-2.82 0L6 21",
  eye: "M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7ZM12 9a3 3 0 1 0 0 6 3 3 0 1 0 0-6z",
  table: "M3 3h18v18H3zM3 9h18M3 15h18M9 3v18M15 3v18",
  book: "M4 19.5A2.5 2.5 0 0 1 6.5 17H20V2H6.5A2.5 2.5 0 0 0 4 4.5v15zM4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5",
  share: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75",
  search: "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16M21 21l-4.3-4.3",
  download: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3",
};
function Icon({ d, size = 16 }: { d: string; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
}

/** Dropdown that closes on pick or when focus leaves it. The editor keeps its selection, so picks act on it. */
function Menu({ label, title, disabled, primary, plain, children }: { label: ReactNode; title: string; disabled?: boolean; primary?: boolean; plain?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative" onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setOpen(false)} onClick={(e) => (e.target as HTMLElement).closest("[role=menuitem]") && setOpen(false)}>
      <Btn title={title} aria-haspopup="menu" aria-expanded={open} disabled={disabled} onClick={() => setOpen((o) => !o)}
        className={`flex items-center gap-1.5 text-[13px] ${primary ? "h-8 bg-brand-purple font-medium text-white hover:!bg-brand-violet" : "h-7 !px-2 text-ink/75 hover:text-ink"}`}>
        {label}{!plain && <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3} aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>}
      </Btn>
      {open && <div role="menu" className={`absolute ${plain ? "left-0" : "right-0"} top-full z-20 mt-1.5 flex max-h-80 w-max min-w-44 max-w-sm flex-col overflow-auto rounded-xl border border-line bg-surface p-1 text-sm shadow-xl shadow-brand-purple/10`}>{children}</div>}
    </div>
  );
}
const MenuItem = ({ onClick, children, disabled, danger, className = "" }: { onClick: () => void; children: ReactNode; disabled?: boolean; danger?: boolean; className?: string }) => (
  <button type="button" role="menuitem" onClick={onClick} disabled={disabled}
    className={`truncate rounded-lg px-3 py-1.5 text-left hover:bg-accent-soft disabled:opacity-50 disabled:hover:bg-transparent ${danger ? "text-danger" : ""} ${className}`}>{children}</button>
);

// The styles this edition offers: every style @rash-framework/styles ships with page CSS (LaTeX-only venues stay out).
const SHOWN = Object.keys(STYLES) as Look[];
