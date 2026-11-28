// Word -> RASH: mammoth gives flat HTML (h1..h6), RASH wants nested sections, a title, a byline, keywords and a bibliography.
import mammoth from "mammoth";
import { parseHTML } from "linkedom";
import { inflateRawSync } from "node:zlib";
import { rashShell, BLANK_BODY } from "@writeditor/rash";
import { HttpError } from "../errors.ts";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const SUP = "⁰¹²³⁴⁵⁶⁷⁸⁹";

/** Text of a block, superscript digits as ¹²³ and <br> as newlines. */
const lines = (e: Element) => e.innerHTML.replace(/<sup>(.*?)<\/sup>/g, (_, t: string) => t.replace(/\d/g, (d) => SUP[+d])).replace(/<br\s*\/?>/g, "\n")
  .replace(/<[^>]*>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").split("\n").map((l) => l.trim()).filter(Boolean);

type Who = { name: string; refs: number[]; orcid: string; email: string; corresponding: boolean };
const num = (s: string) => [...s].map((c) => SUP.indexOf(c)).join("");

/** The lead blocks (before the first heading): authors with ¹² marks, numbered affiliations, ORCID and corresponding-author lines. Returns what it did not use. */
function byline(lead: Element[]) {
  const people: Who[] = [], affs = new Map<string, string>();
  const rest = [...lead];
  const first = rest[0] && lines(rest[0]).length === 1 && lines(rest[0])[0].length < 400 ? rest.shift()! : null;
  const segs = first ? lines(first)[0].split(/\s*[·;]\s*|\s+and\s+/).flatMap((s, _, all) => (all.length === 1 ? s.split(/\s*,\s*(?![⁰¹²³⁴⁵⁶⁷⁸⁹])/) : [s])) : [];
  for (const s of segs) {
    const m = /^(.*?)\s*([⁰¹²³⁴⁵⁶⁷⁸⁹*†‡,\s]*)$/.exec(s.trim());
    if (m?.[1]) people.push({ name: m[1], refs: [...m[2]].filter((c) => SUP.includes(c)).map((c) => SUP.indexOf(c)), orcid: "", email: "", corresponding: false });
  }
  for (const p of [...rest]) {
    const ls = lines(p), who = (n: string) => people.find((x) => x.name.toLowerCase() === n.trim().toLowerCase());
    if (people.length && ls.length && ls.every((l) => /^[⁰¹²³⁴⁵⁶⁷⁸⁹]+\s*\S/.test(l))) {
      for (const l of ls) { const m = /^([⁰¹²³⁴⁵⁶⁷⁸⁹]+)\s*(.+)$/.exec(l)!; affs.set(num(m[1]), m[2]); }
    } else if (people.length && ls.some((l) => /^ORCID|^Corresponding author/i.test(l))) {
      for (const l of ls) {
        if (/^ORCID/i.test(l)) for (const seg of l.replace(/^ORCID[^:]*:\s*/i, "").split(/\s*·\s*/)) { const m = /^(.*?)\s+(\d{4}-\d{4}-\d{4}-\d{3}[\dX])$/.exec(seg); if (m && who(m[1])) who(m[1])!.orcid = m[2]; }
        const c = /^Corresponding author:\s*([^,]+),?\s*(\S+@\S+)?/i.exec(l);
        if (c && who(c[1])) Object.assign(who(c[1])!, { corresponding: true, email: c[2] ?? "" });
      }
    } else continue;
    rest.splice(rest.indexOf(p), 1);
  }
  if (!people.length) return { head: "", rest: lead };
  const used = [...new Set(people.flatMap((p) => p.refs))].filter((n) => affs.has(String(n)));
  const head = people.map((p, i) => {
    const w = `about="#author_${i + 1}"`;
    return `<meta ${w} typeof="schema:Person" property="schema:name" name="dc.creator" content="${esc(p.name)}"/>`
      + (p.email ? `<meta ${w} property="schema:email" content="${esc(p.email)}"/>` : "")
      + (p.orcid ? `<link ${w} property="schema:sameAs" href="https://orcid.org/${p.orcid}"/>` : "")
      + (p.corresponding ? `<meta ${w} property="schema:contactPoint" content="corresponding author"/>` : "")
      + p.refs.filter((n) => used.includes(n)).map((n) => `<link ${w} property="schema:affiliation" href="#affiliation_${used.indexOf(n) + 1}"/>`).join("");
  }).join("") + used.map((n, i) => `<meta about="#affiliation_${i + 1}" typeof="schema:Organization" property="schema:name" content="${esc(affs.get(String(n))!)}"/>`).join("");
  return { head, rest };
}

const NAME = "[A-Z][\\p{L}'’-]+(?: (?:and|&) [A-Z][\\p{L}'’-]+| et al\\.?)?";
const CITE = new RegExp(`\\(([^()]{0,300}?\\d{4}[a-z]?[^()]{0,300})\\)|(${NAME}) \\((\\d{4}[a-z]?)(?:,[^)]*)?\\)`, "gu");
const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const first = (authors: string) => fold(authors.split(/ (?:and|&) | et al\.?/)[0].trim());

/** Link author-year citations in the body to the bibliography entry they name: "(Orr and Kang, 2024; Kwok, 2026)", "Aroyo and Welty (2015)".
 * shortcut: matches first-author surname + year in one text node; "[1]" styles, citations split by formatting and entries without "(year)" are left as text, upgrade when imports need them. */
function linkCitations(body: string) {
  const { document } = parseHTML(`<!DOCTYPE html><html><body>${body}</body></html>`);
  const refs = [...document.querySelectorAll("li[role=doc-biblioentry]")].map((li) => ({ id: li.id, text: li.textContent!, who: fold(li.textContent!.split(/,|\.\s*\(/)[0].trim()), year: /\((\d{4}[a-z]?)\)/.exec(li.textContent!)?.[1] }));
  const find = (authors: string, year: string) => {
    const letter = /[a-z]$/.exec(year)?.[0];
    // The reference list may lack the a/b suffix the text uses: then a is the first entry by that author and year, b the second.
    const same = refs.filter((r) => r.who === first(authors) && r.year === year.replace(/[a-z]$/, ""));
    const hits = letter && same.length > 1 ? same.slice(letter.charCodeAt(0) - 97).slice(0, 1) : refs.filter((r) => r.who === first(authors) && r.year === year);
    const second = /(?: and | & )([A-Z][\p{L}'’-]+)/u.exec(authors)?.[1];
    return (hits.length > 1 ? hits.filter((r) => second && r.text.includes(second)) : hits)[0]; // ambiguous and unresolved: leave as text
  };
  const a = (id: string, t: string) => `<a href="#${id}">${esc(t)}</a>`;
  const walk = (el: Element) => {
    if (el.matches("a, h1, section[role=doc-bibliography]")) return;
    el.normalize(); // linkedom splits text at every &amp;
    for (const n of [...el.childNodes] as Node[]) {
      if (n.nodeType === 1) { walk(n as Element); continue; }
      const t = n.textContent!;
      let last = 0, html = "";
      for (const m of t.matchAll(CITE)) {
        const linked = m[1] !== undefined
          ? "(" + m[1].split(/(;\s*)/).map((part) => { const c = /^(.*?),?\s*(\d{4}[a-z]?)(?:,.*)?$/.exec(part); const r = c && part.trim() && find(c[1], c[2]); return r ? a(r.id, part) : esc(part); }).join("") + ")"
          : (() => { const r = find(m[2], m[3]); return r ? a(r.id, m[0]) : esc(m[0]); })();
        html += esc(t.slice(last, m.index)) + linked; last = m.index! + m[0].length;
      }
      if (!last) continue;
      const box = document.createElement("span");
      box.innerHTML = html + esc(t.slice(last));
      (n as ChildNode).replaceWith(...box.childNodes);
    }
  };
  walk(document.body);
  return document.body.innerHTML;
}

const CAPTION = /^(<strong>)?\s*(Table|Figure|Fig\.)\s*\d+\s*(?:[.:]\s*(<\/strong>)?|<\/strong>\s*[.:])\s*/i;
const isFloat = (e?: Element) => e?.tagName === "TABLE" || (e?.tagName === "P" && !!e.querySelector("img") && !e.textContent!.trim());
const isCaption = (e?: Element) => e?.tagName === "P" && CAPTION.test(e.innerHTML);

/** RASH only allows images and tables inside a <figure> with a caption: pair each with the "Table 1." / "Figure 2." paragraph before or after it. Word marks every table row as a header and wraps cell text in <p>; only the first row is a header. */
function figures(document: Document, kids: Element[]) {
  const out: Element[] = [];
  for (let i = 0; i < kids.length; i++) {
    const e = kids[i];
    const [item, cap] = isCaption(e) && isFloat(kids[i + 1]) ? [kids[++i], e] : [e, isFloat(e) && isCaption(kids[i + 1]) ? kids[++i] : undefined];
    if (!isFloat(item)) { out.push(item); continue; }
    if (item.tagName === "TABLE") {
      item.querySelectorAll("tr").forEach((tr, r) => tr.querySelectorAll("td, th").forEach((c) => {
        const cell = document.createElement(r ? "td" : "th");
        cell.innerHTML = [...c.children].map((p) => p.innerHTML).join(" ") || c.innerHTML;
        c.replaceWith(cell);
      }));
    }
    const fig = document.createElement("figure"), caption = document.createElement("figcaption");
    caption.innerHTML = cap ? cap.innerHTML.replace(CAPTION, "") : "";
    fig.append(item, caption);
    out.push(fig);
  }
  return out;
}

const MAX_IMAGE = 300_000; // characters of base64, about 220 KB; shortcut: big images are dropped, not stored elsewhere, upgrade with image storage

const MAX_UNZIPPED = 100 * 1024 * 1024;
/** mammoth unpacks a whole .docx in memory, and the upload limit counts compressed bytes: a small zip that expands to gigabytes would stop the server for everyone.
 * Inflate every entry here first with a hard total cap. shortcut: zip64 and compression methods other than stored/deflate are refused, which Word never writes. */
export function assertZipBounded(buf: Buffer) {
  const bad = () => new HttpError(400, "That .docx is invalid or too large once unpacked");
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0 || end + 22 > buf.length) throw bad();
  const declared = buf.readUInt16LE(end + 10);
  let n = 0, at = buf.readUInt32LE(end + 16), total = 0;
  // Walk like jszip does, until the signature stops matching: its EOCD count is not trusted, so extra records can't hide.
  while (at + 46 <= buf.length && buf.readUInt32LE(at) === 0x02014b50) {
    n++;
    const method = buf.readUInt16LE(at + 10), csize = buf.readUInt32LE(at + 20), usize = buf.readUInt32LE(at + 24), local = buf.readUInt32LE(at + 42);
    at += 46 + buf.readUInt16LE(at + 28) + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
    if (csize === 0xffffffff || usize === 0xffffffff || local === 0xffffffff || local + 30 > buf.length) throw bad();
    const from = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28), data = buf.subarray(from, from + csize);
    try { total += method === 0 ? data.length : method === 8 ? inflateRawSync(data, { maxOutputLength: MAX_UNZIPPED - total + 1 }).length : Infinity; } catch { throw bad(); }
    if (total > MAX_UNZIPPED) throw bad();
  }
  if (n !== declared) throw bad();
}

/** shortcut: a lone leading <h1> is the title; upgrade when imports need it. */
export const docxToRash = async (buf: Buffer, uploader: string) => (assertZipBounded(buf), flatToRash((await mammoth.convertToHtml({ buffer: buf })).value, uploader));

/** The document as plain flat HTML (no images), for showing next to the RASH the import produces. */
export const docxPreview = async (buf: Buffer) => (assertZipBounded(buf), (await mammoth.convertToHtml({ buffer: buf }, { convertImage: mammoth.images.imgElement(async () => ({ src: "" })) })).value);

/** Strip trailing <br> tags in linear time (a `(<br>)+$` regex is quadratic on long runs). */
function trimBr(s: string) {
  let end = s.length;
  for (let i; (i = s.lastIndexOf("<", end - 1)) >= 0 && /^<br\s*\/?>$/.test(s.slice(i, end)); end = i);
  return s.slice(0, end);
}

export function flatToRash(value: string, uploader: string) {
  const { document } = parseHTML(`<!DOCTYPE html><html><body>${value}</body></html>`);
  // Word images arrive inlined as base64 and would live in every copy of the paper: keep small ones, drop the rest (with their paragraph).
  for (const img of [...document.querySelectorAll("img")]) if ((img.getAttribute("src") ?? "").length > MAX_IMAGE) (img.closest("p") ?? img).remove();
  // Word bookmarks arrive as empty <a id="_xxx"></a>; headings and paragraphs left with no text (nbsp counts as none) would open empty sections and defeat the lone-title test.
  for (const a of [...document.querySelectorAll("a[id]:not([href])")]) if (!a.textContent) a.remove();
  for (const e of [...document.body.children]) if (/^(H[1-6]|P)$/.test(e.tagName) && !e.textContent!.replace(/[\s\u00a0]/g, "") && !e.querySelector("img")) e.remove();
  // A heading with a <br> is a heading plus the paragraph typed under it with Shift+Enter.
  for (const h of [...document.body.querySelectorAll("h1, h2, h3, h4, h5, h6")]) {
    const m = /^(.*?)(?:<br\s*\/?>)+([^]*)$/.exec(h.innerHTML);
    if (m?.[1].replace(/<[^>]*>/g, "").trim() && m[2].replace(/<[^>]*>|&nbsp;|\s/g, "")) { const p = document.createElement("p"); p.innerHTML = trimBr(m[2]); h.innerHTML = m[1]; h.after(p); }
  }
  const kids = figures(document, [...document.body.children] as Element[]);
  const lone = kids.filter((e) => e.tagName === "H1").length === 1 && kids[0]?.tagName === "H1";
  const title = lone ? kids.shift()!.textContent!.trim() : "";
  const at = kids.findIndex((e) => /^H[1-6]$/.test(e.tagName));
  const { head, rest: lead } = byline(at < 0 ? kids : kids.slice(0, at));
  let out = "", depth = 0, role = "", bib: string[] = [], keywords: string[] = [], nb = 0;
  const flush = () => { if (bib.length) out += `<ul>${bib.map((r) => `<li id="b${++nb}" role="doc-biblioentry"><p>${r}</p></li>`).join("")}</ul>`; bib = []; }; // ids run on across lists: one id, one entry
  for (const e of [...lead, ...(at < 0 ? [] : kids.slice(at))]) {
    const h = /^H([1-6])$/.exec(e.tagName);
    if (h && role === "doc-bibliography" && /\(\d{4}[a-z]?\)/.test(e.textContent!)) bib.push(e.innerHTML); // reference line mis-styled as a heading
    else if (h) {
      flush();
      const level = Math.min(Math.max(1, +h[1] - (lone ? 1 : 0)), depth + 1); // a skipped level can't open a section without a heading
      for (; depth >= level; depth--) out += "</section>";
      const name = e.textContent!.trim().replace(/^\d+(\.\d+)*\s+/, "").toLowerCase();
      role = level === 1 && name === "abstract" ? "doc-abstract" : level === 1 && /^(references|bibliography)\b/.test(name) ? "doc-bibliography" : "";
      out += `<section${role ? ` role="${role}"` : ""}><h1>${role === "doc-bibliography" ? "References" : e.innerHTML}</h1>`; depth++; // the bibliography's heading is the system's, not the Word text ("References (to check)")
    } else if (/^Keywords?\s*[:.—-]/i.test(e.textContent!.trim()) && !keywords.length) {
      keywords = e.textContent!.trim().replace(/^Keywords?\s*[:.—-]\s*/i, "").split(/\s*[;,]\s*/).filter(Boolean);
    } else if (role === "doc-bibliography" && e.tagName === "P") {
      bib.push(e.innerHTML);
    } else {
      if (!depth) { out += "<section><h1>Front matter</h1>"; depth++; }
      out += e.outerHTML;
    }
  }
  flush();
  return rashShell(title, uploader, linkCitations(out + "</section>".repeat(depth)) || BLANK_BODY, (head || `<meta name="dc.creator" content="${esc(uploader)}"/>`) + keywords.map((k) => `<meta property="prism:keyword" content="${esc(k)}"/>`).join(""));
}
