"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { parseRASH, byline, paperMeta } from "@writeditor/rash";
import { norm, type BlockKey } from "@/lib/link";
import { BASE, STYLES, withoutPage, type Style } from "@writeditor/styles";


export type Look = keyof typeof STYLES;
// The sheet the draft is drawn on: the style's page size and margins (the @page rules are stripped from the draft).
const sheet = (s: Style) => `width:${s.page.size[0]}mm;min-height:${s.page.size[1]}mm;padding:${s.page.margins.map((m) => m + "mm").join(" ")}`;
export const styleLabel = (s: Style) => `${s.name} · ${s.paper}`;

// Page 1 of a style with columns after it (Style.page.rest) is whatever fits on it. Lay the start of the paper out once, see which blocks land on page 1,
// and move the rest into .p-rest (columns, from page 2). A paragraph or list item that crosses the foot of page 1 is cut where Paged.js cut it, a list between its items; a figure or code block moves whole.
const after = (n: Node) => { const out: Node[] = []; for (let s = n.nextSibling; s; s = s.nextSibling) out.push(s); return out; };
async function startColumns(copy: HTMLElement, paperCss: Record<string, string>[]) {
  const first = copy.querySelector<HTMLElement>(".p-first");
  if (!first) return;
  copy.querySelectorAll<HTMLElement>("*").forEach((e, i) => { e.dataset.pid = String(i); }); // Paged.js keeps attributes: this names each block on the page it lands on
  // The blocks a page can break between: paragraphs, headings, figures, code, and the items of a list (each is a paragraph of its own).
  const leaves = [...first.querySelectorAll<HTMLElement>("h1, p, figure, pre, blockquote, ul > li, ol > li")].filter((e) => !e.closest(".p-side") && !(e.tagName === "LI" ? e.parentElement!.parentElement! : e.parentElement!).closest("figure, ul, ol, pre, blockquote"));
  const probe = copy.cloneNode(true) as HTMLElement; // only the start is laid out: a few pages of text are plenty to fill page 1
  let chars = 0;
  [...probe.querySelector(".p-first")!.children].forEach((c) => { if (chars > 15000) c.remove(); else chars += c.textContent!.length; });
  const stage = Object.assign(document.createElement("div"), {}), t = document.createElement("template");
  stage.style.cssText = "position:fixed;left:-99999px;top:0;visibility:hidden";
  t.content.append(probe);
  document.body.append(stage);
  const { Previewer } = await import("pagedjs"), p = new Previewer(), onPage = new Map<string, HTMLElement>();
  try {
    await p.preview(t.content, paperCss, stage);
    stage.querySelector(".pagedjs_page_content")?.querySelectorAll<HTMLElement>("[data-pid]").forEach((e) => onPage.set(e.dataset.pid!, e));
  } finally { p.polisher.destroy(); stage.remove(); }
  const leaf = leaves.find((l) => { const f = onPage.get(l.dataset.pid!); return !f || f.dataset.splitTo !== undefined; });
  if (!leaf) return; // it all fits on page 1
  const head = onPage.get(leaf.dataset.pid!)?.textContent ?? "";
  let tail = false;
  if ((leaf.tagName === "P" || leaf.tagName === "LI") && head.trim()) { // the head of the paragraph stays on page 1: cut after as many letters as Paged.js kept there
    let k = head.replace(/\s/g, "").length;
    const w = document.createTreeWalker(leaf, NodeFilter.SHOW_TEXT);
    cut: for (let n = w.nextNode(); n; n = w.nextNode()) for (let i = 0; i < (n as Text).data.length; i++) if (!/\s/.test((n as Text).data[i]) && --k === 0) {
      const r = document.createRange(), part = leaf.cloneNode(false) as HTMLElement;
      r.setStart(leaf, 0); r.setEnd(n, i + 1);
      part.removeAttribute("id"); part.append(r.extractContents()); leaf.before(part);
      tail = true; if (leaf.tagName === "LI") leaf.dataset.cont = ""; // the rest of a list item has no marker (see base.css)
      break cut;
    }
  }
  // Everything from the leaf on moves to .p-rest; the sections that hold it are cut in two, and the second halves carry data-cont (see base.css) so they are not numbered again.
  let moving: Node[] = [leaf, ...after(leaf)];
  for (let a = leaf.parentElement!; a !== first; a = a.parentElement!) {
    const c = a.cloneNode(false) as HTMLElement;
    c.removeAttribute("id"); c.dataset.cont = "";
    c.append(...moving);
    if (a instanceof HTMLOListElement) (c as HTMLOListElement).start = a.start + a.children.length - (tail && a === leaf.parentElement ? 1 : 0); // the numbers go on
    moving = [c, ...after(a)];
  }
  const rest = Object.assign(document.createElement("div"), { className: "p-rest" });
  rest.append(...moving); first.after(rest);
}

/** The paper as paginated A4 pages, like the compiled PDF, with no LaTeX step. Print it to save the PDF. */
export default function Preview({ rash, template, onClose, embedded, autoPrint, focus, onPick, anon, onAnon }: {
  rash: string; template: Look; onClose?: () => void;
  /** In-page pane (split view) instead of the full-screen dialog; "Save as PDF" then calls onClose. */
  embedded?: boolean; autoPrint?: boolean;
  /** The paragraph the cursor is in: shaded here, and scrolled into view when it isn't visible. */
  focus?: BlockKey | null;
  /** A click on a paragraph, named like `focus`; return false when the page has no such paragraph. */
  onPick?: (k: BlockKey) => boolean;
  /** Blind-review view: no author names, affiliations, contacts or acknowledgements. Preview only: the RASH export keeps them. */
  anon?: boolean; onAnon?: (on: boolean) => void;
}) {
  const target = useRef<HTMLDivElement>(null), draft = useRef<HTMLDivElement>(null), built = useRef<HTMLElement | null>(null);
  const [view, setView] = useState<"draft" | "pages">("draft");
  const [pages, setPages] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [zoom, setZoom] = useState(1);
  const printed = useRef(false);
  const [busy, setBusy] = useState(false);
  const prev = useRef<{ polisher: { destroy(): void } } | null>(null); // the Previewer whose pages are on screen
  const blocks = useRef<BlockKey[]>([]); // data-blk i on a page element is blocks[i]; set before layout, so a paragraph split over two pages still maps to its whole text
  const focusRef = useRef(focus);
  focusRef.current = focus;
  const showFocus = (scroll: boolean) => {
    const f = focusRef.current, i = f ? blocks.current.findIndex((b) => b.text === f.text && b.nth === f.nth) : -1;
    for (const root of [draft.current, target.current]) {
      if (!root) continue;
      root.querySelectorAll(".pv-cur").forEach((e) => e.classList.remove("pv-cur"));
      if (i < 0) continue;
      const els = root.querySelectorAll<HTMLElement>(`[data-blk="${i}"]`);
      els.forEach((e) => e.classList.add("pv-cur"));
      const r = els[0]?.getBoundingClientRect(), sc = root.parentElement!.getBoundingClientRect();
      if (scroll && !root.hidden && r && (r.top < sc.top || r.bottom > sc.bottom)) els[0].scrollIntoView({ block: "center", behavior: "smooth" });
    }
  };
  const focusKey = focus ? `${focus.nth}:${focus.text}` : "";
  useEffect(() => showFocus(true), [focusKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const click = (e: React.MouseEvent) => {
    let el = (e.target as HTMLElement).closest<HTMLElement>("[data-blk]");
    while (el && onPick) { if (onPick(blocks.current[+el.dataset.blk!])) return e.preventDefault(); el = el.parentElement?.closest<HTMLElement>("[data-blk]") ?? null; }
  };

  // Two views of the same build. The draft is the paper as one continuous sheet in the same fonts and numbering: instant, shown on every change.
  // The pages are Paged.js's real layout, slower, swapped in once edits pause (and on first open).
  const show = (which: "draft" | "pages") => {
    const a = draft.current, b = target.current, sc = b?.parentElement;
    if (!a || !b || !sc) return;
    const room = () => Math.max(1, sc.scrollHeight - sc.clientHeight), at = sc.scrollTop / room(); // keep your place by proportion: the two views differ in height
    a.hidden = which !== "draft"; b.hidden = which !== "pages";
    sc.scrollTop = at * room();
    setView(which);
  };

  useEffect(() => {
      const d = new DOMParser().parseFromString(rash, "text/html");
      const paper = parseRASH(rash), real = byline(paper), by = anon ? { ...real, authors: [], affiliations: [] } : real, meta = paperMeta(paper);
      if (anon) d.body.querySelectorAll('[role="doc-acknowledgements"]').forEach((e) => e.remove());
      const line = (tag: string, className: string, text: string) => Object.assign(document.createElement(tag), { className, textContent: text });
      const span = (className: string, text: string, data: Record<string, string>) => {
        const s = Object.assign(document.createElement("span"), { className, textContent: text });
        Object.assign(s.dataset, data);
        return s;
      };
      const authors = document.createElement("p");
      authors.className = "p-authors";
      if (by.authors.length) authors.dataset.short = by.authors[0].name + (by.authors.length > 1 ? " et al." : ""); // a style's running head
      by.authors.forEach((a, i) => {
        const marks = [...a.refs, ...(a.corresponding ? ["*"] : [])].join(",");
        authors.append(i ? ", " : "", span("p-author", a.name, marks ? { refs: marks } : {}));
        if (template === "rash" && a.orcid) authors.append(line("span", "orcid", "iD")); // the badge the page shows, as in the editor
      });
      by.affiliations.forEach((a, i) => authors.append(span("p-aff", "", { refs: String(i + 1), text: a })));
      const contacts = by.authors.filter((a) => a.corresponding);
      if (contacts.length) authors.append(span("p-aff", "", { refs: "*", note: "", text: `Corresponding author${contacts.length > 1 ? "s" : ""}: ${contacts.map((a) => a.name).join(", ")}` }));
      const emails = by.authors.filter((a) => a.email).map((a) => a.email + (a.orcid ? ` (ORCID ${a.orcid})` : ""));
      if (emails.length) authors.append(span("p-aff", "", { refs: "", note: "", text: emails.join(", ") }));
      // Tag each text block so a click, or the cursor, can name it (see lib/link.ts). Only the innermost: a list item holding a paragraph is one block.
      const sel = "h1, p, figcaption, pre, li, th, td", seen = new Map<string, number>();
      blocks.current = [];
      d.body.querySelectorAll<HTMLElement>(sel).forEach((el) => {
        const text = norm(el.textContent ?? "");
        if (!text || el.querySelector(sel)) return;
        const nth = seen.get(text) ?? 0;
        seen.set(text, nth + 1);
        el.dataset.blk = String(blocks.current.push({ text, nth }) - 1);
      });
      const box = document.createElement("div");
      box.className = "paper-pdf";
      box.append(line("h1", "p-title", meta.title || "Untitled"));
      if (meta.subtitle) box.append(line("p", "p-subtitle", meta.subtitle));
      if (anon) authors.append("Anonymous Authors");
      if (anon || by.authors.length) box.append(authors);
      if (meta.keywords.length) box.append(line("p", "p-keywords", meta.keywords.join(", "))); // same order as the editor: title, subtitle, authors, keywords, then the body
      box.append(...d.body.childNodes);
      built.current = box;
      const css = document.createElement("style"); // its CSS drops @page, which would otherwise reach the app's own print
      css.textContent = `@scope {${withoutPage(BASE + STYLES[template].css)}}`; // @scope: the draft only. Its `.paper-pdf { counter-reset }` would otherwise match every page of the Paged.js layout, which uses the same class, and restart the heading numbers on each
      const page = document.createElement("div");
      page.style.cssText = sheet(STYLES[template]) + ";box-sizing:border-box;margin:0 auto 16px;background:#fff;box-shadow:0 1px 6px rgba(0,0,0,.18)";
      page.append(box.cloneNode(true));
      const next = page.cloneNode(false) as HTMLElement; // the paper always shows a second, empty sheet; shortcut: shown even when the text already fills several
      next.className = "no-print"; next.setAttribute("aria-hidden", "true");
      draft.current!.replaceChildren(css, page, next);
      show("draft");
      showFocus(true);
  }, [rash, template, anon]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let previewer: { polisher: { destroy(): void } } | null = null;
    let live = true;
    const stage = document.createElement("div"); // pages are laid out here, hidden, and swapped in whole
    stage.style.cssText = "position:fixed;left:-99999px;top:0;visibility:hidden";
    setBusy(true);
    setError("");
    const timer = setTimeout(async () => {
      try {
        const { Previewer } = await import("pagedjs");
        if (!live || !target.current || !built.current) return;
        const paperCss = [{ [`${location.origin}/paper.css`]: BASE + STYLES[template].css }];
        // A paper shorter than one page is laid out again with an empty second page, so the view always starts with page 1 and a blank page 2.
        const lay = async (blank: boolean) => {
          const t = document.createElement("template"), copy = built.current!.cloneNode(true) as HTMLElement;
          if (STYLES[template].page.rest) await startColumns(copy, paperCss);
          if (blank) copy.append(Object.assign(document.createElement("div"), { className: "p-blank", textContent: "\u00a0" }));
          t.content.append(copy);
          const p = new Previewer();
          previewer = p;
          document.body.append(stage);
          return { p, blank, flow: await p.preview(t.content, paperCss, stage) };
        };
        let { p, blank, flow } = await lay(false);
        if (flow.total < 2 && live) { p.polisher.destroy(); stage.replaceChildren(); ({ p, blank, flow } = await lay(true)); }
        if (live) {
          target.current.replaceChildren(...stage.childNodes); prev.current?.polisher.destroy(); prev.current = p;
          setPages(blank ? 1 : flow.total); setBusy(false); show("pages"); showFocus(true);
          if (autoPrint && !printed.current) { printed.current = true; setTimeout(() => window.print(), 300); }
        }
      } catch (e) { if (live) { setError(String((e as Error)?.message ?? e)); setBusy(false); } }
      finally { stage.remove(); }
    }, pages == null ? 0 : 1000); // first open lays out at once; while you keep typing the draft carries the preview
    return () => { live = false; clearTimeout(timer); if (previewer !== prev.current) previewer?.polisher.destroy(); }; // drop Paged.js's global @page styles; the shown pages keep theirs until replaced
  }, [rash, template, anon]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => prev.current?.polisher.destroy(), []);

  useEffect(() => {
    if (embedded) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose?.();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, embedded]);

  // A4 is ~794px wide: scale the sheets down to fit a narrow pane.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!embedded || !box.current) return;
    const ro = new ResizeObserver(([e]) => setZoom(Math.min(1, (e.contentRect.width - 24) / 800)));
    ro.observe(box.current);
    return () => ro.disconnect();
  }, [embedded]);

  const bar = (
    <>
      <span className="text-sm font-medium">{embedded ? "Preview" : "PDF preview"}</span>
      <span className="text-xs text-muted" role="status">{error ? `Preview failed, your paper is safe: ${error}` : view === "draft" ? (busy ? "Draft, laying out pages…" : "Draft") : `${pages} page${pages === 1 ? "" : "s"}`}</span>
      {onAnon && <label className="flex items-center gap-1.5 text-xs text-muted" title="Hide author names, affiliations and acknowledgements in this preview"><input type="checkbox" checked={!!anon} onChange={(e) => onAnon(e.target.checked)} />Anonymize</label>}
      <span className="text-xs text-muted">{styleLabel(STYLES[template])}</span>
      <div className="flex-1" />
    </>
  );
  if (embedded) return (
    <div ref={box} className="pdf-preview flex min-h-0 flex-1 flex-col bg-[#e9e8f0]">
      <div className="no-print flex flex-wrap items-center gap-2 border-b border-line bg-surface px-3 py-2">
        {bar}
        <button onClick={onClose} disabled={pages == null} title="Opens your browser's print dialog: choose “Save as PDF” and turn off headers and footers" className="rounded-lg bg-brand-purple px-3 py-1 text-sm font-medium text-white hover:brightness-110 disabled:opacity-50">Save as PDF</button>
      </div>
      <div onClick={click} className={`pdf-scroll min-h-0 flex-1 overflow-auto py-4 ${onPick ? "pdf-link" : ""}`}><div ref={draft} style={{ zoom }} /><div ref={target} style={{ zoom }} /></div>
    </div>
  );

  return createPortal(
    <div className="pdf-preview fixed inset-0 z-50 flex flex-col bg-[#e9e8f0]" role="dialog" aria-modal="true" aria-label="PDF preview">
      <div className="no-print flex items-center gap-3 border-b border-line bg-surface px-4 py-2.5">
        {bar}
        <button onClick={() => window.print()} disabled={pages == null} title="Choose “Save as PDF” and turn off headers and footers"
          className="rounded-lg bg-brand-purple px-3.5 py-1.5 text-sm font-medium text-white hover:brightness-110 disabled:opacity-50">Save as PDF</button>
        <button onClick={onClose} className="rounded-lg border border-line px-3 py-1.5 text-sm hover:bg-accent-soft">Close</button>
      </div>
      <div className="pdf-scroll min-h-0 flex-1 overflow-auto py-8"><div ref={draft} /><div ref={target} /></div>
    </div>,
    document.body,
  );
}
