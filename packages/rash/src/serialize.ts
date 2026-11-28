import { Schema, Fragment, Mark, DOMParser as PMParser, DOMSerializer, type Node as PMNode, type DOMOutputSpec } from "prosemirror-model";
import { win } from "./dom.ts";
import { schema } from "./schema.ts";
import { SUBTITLE, bodyStart, paperMeta, headExtras, headField, byline, type Author } from "./head.ts";
import { original } from "./suggest.ts";
import { annotationsScript } from "./annotations.ts";

// ---------- doc -> RASH HTML ----------
const BLOCK = /^(section|h1|p|figure|figcaption|ul|ol|li|blockquote|pre|table|tbody|tr|th|td)$/i;

function pretty(node: Element, depth = 0): string {
  const pad = "  ".repeat(depth);
  let out = "";
  for (const child of node.childNodes as unknown as Element[]) {
    if (child.nodeType === 1 && BLOCK.test(child.tagName) && [...child.children].some((c) => BLOCK.test(c.tagName))) {
      const open = (child.cloneNode(false) as Element).outerHTML.replace(/<\/\w+>$/, "");
      out += `${pad}${open}\n${pretty(child, depth + 1)}${pad}</${child.tagName.toLowerCase()}>\n`;
    } else if (child.nodeType === 1) {
      out += `${pad}${child.outerHTML}\n`;
    } else if (child.textContent?.trim()) {
      out += pad + child.textContent + "\n";
    }
  }
  return out;
}

export type Csl = { "citation-key"?: string; [field: string]: unknown };
/** The CSL-JSON of a bibliography entry (list_item), or null. */
export function cslOf(node: PMNode): Csl | null {
  try { const o = JSON.parse(node.attrs.csl); return o && typeof o === "object" && !Array.isArray(o) ? o : null; } catch { return null; }
}
const cslEntries = (doc: PMNode) => {
  const out: [string, Csl][] = [];
  doc.descendants((n) => {
    const c = n.type.name === "list_item" && n.attrs.role === "doc-biblioentry" && n.attrs.id ? cslOf(n) : null;
    if (c) out.push([n.attrs.id, c]);
  });
  return out;
};
/** A complete RASH document around `body`, its creator as dc.creator unless `head` says otherwise. */
export const rashShell = (title: string, author: string, body: string, head = `<meta name="dc.creator" content="${esc(author)}"/>`) =>
  `<!DOCTYPE html><html><head><title>${esc(title)}</title>${head}</head><body>${body}</body></html>`;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export const toHTML = (node: PMNode) => {
  const box = win.document.createElement("div");
  box.appendChild(DOMSerializer.fromSchema(schema).serializeNode(node, { document: win.document }));
  return pretty(box).trim();
};

/** Highwire tags Google Scholar reads, derived from what the paper already holds and never stored (the parser skips them). */
const scholar = (doc: PMNode, m: ReturnType<typeof paperMeta>, authors: Author[]): [string, string][] => [
  ["citation_title", m.title], ...authors.map((a) => ["citation_author", a.name] as [string, string]),
  ["citation_publication_date", headField(doc, "date").replace(/-/g, "/")], ["citation_doi", headField(doc, "doi")],
  ["citation_language", headField(doc, "language")], ["citation_keywords", m.keywords.join("; ")],
].filter((t): t is [string, string] => !!t[1].trim());

/** `annotations` = the paper's Y.Map "annotations" entries (comments and replies); they are written next to the suggestions. */
export function serializeRASH(full: PMNode, annotations: Record<string, unknown> = {}): string {
  const doc = original(full); // body = original text; suggestions go to the head as annotations
  const box = win.document.createElement("div");
  box.appendChild(DOMSerializer.fromSchema(schema).serializeFragment(doc.content.cut(bodyStart(doc)), { document: win.document }));
  const m = paperMeta(doc);
  // RASH author metadata (RDFa + Dublin Core): one Person per author, one Organization per distinct affiliation.
  const by = byline(doc);
  const meta = by.authors.map((a, i) => {
    const who = `about="#author_${i + 1}"`;
    return `  <meta ${who} typeof="schema:Person" property="schema:name" name="dc.creator" content="${esc(a.name)}"/>\n`
      + (a.email ? `  <meta ${who} property="schema:email" content="${esc(a.email)}"/>\n` : "")
      + (a.orcid ? `  <link ${who} property="schema:sameAs" href="https://orcid.org/${esc(a.orcid)}"/>\n` : "")
      // shortcut: our own convention for the corresponding author (RASH has none); revisit if RASH adds one.
      + (a.corresponding ? `  <meta ${who} property="schema:contactPoint" content="corresponding author"/>\n` : "")
      + a.roles.map((r) => `  <meta ${who} property="schema:roleName" content="${esc(r)}"/>\n`).join("")
      + a.refs.map((n) => `  <link ${who} property="schema:affiliation" href="#affiliation_${n}"/>\n`).join("");
  }).join("") + by.affiliations.map((a, i) => `  <meta about="#affiliation_${i + 1}" typeof="schema:Organization" property="schema:name" content="${esc(a)}"/>\n`).join("")
    + cslEntries(doc).map(([id, c]) => `  <meta about="#${esc(id)}" property="writ:csl" content="${esc(JSON.stringify(c))}"/>\n`).join("")
    + annotationsScript(full, annotations)
    + m.keywords.map((k) => `  <meta property="prism:keyword" content="${esc(k)}"/>\n`).join("")
    + scholar(doc, m, by.authors).map(([k, v]) => `  <meta name="${k}" content="${esc(v)}"/>\n`).join("")
    + headExtras(doc).map((i) => `  <${i.tag} ${Object.entries(i.attrs).map(([k, v]) => `${k}="${esc(v)}"`).join(" ")}/>\n`).join("");
  return `<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" prefix="schema: http://schema.org/ prism: http://prismstandard.org/namespaces/basic/2.0/ dcterms: http://purl.org/dc/terms/ writ: urn:writ:">
<head>
  <meta charset="UTF-8"/>
  <meta name="viewport" content="width=device-width, initial-scale=1"/>
  <title>${esc(m.title + (m.subtitle ? SUBTITLE + m.subtitle : ""))}</title>
${meta}</head>
<body>
${xhtml(pretty(box, 1))}</body>
</html>
`;
}

/** RASH must be well-formed XML: self-close void elements, and no HTML-only named entities. */
const xhtml = (s: string) => s
  .replace(/<(img|br|hr)((?:\s+[^\s=>/]+(?:="[^"]*")?)*)\s*\/?>/g, "<$1$2/>")
  .replace(/&nbsp;/g, "&#160;");
