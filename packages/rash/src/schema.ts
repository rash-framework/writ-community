import { Schema, type Node as PMNode, type DOMOutputSpec } from "prosemirror-model";

type Attrs = Record<string, unknown>;
const id = (d: HTMLElement) => d.getAttribute("id") || null;
// Only these URL schemes may reach the DOM or LaTeX; blocks javascript:/data: links.
export const safeHref = (h: unknown): h is string => typeof h === "string" && /^(https?:|mailto:|#)/i.test(h.trim());
// Images stay inside the page: embedded data:image or a relative path. An http(s) address would make every reader's browser call out to that server (tracking).
/** The width a figure's image was given, as a whole percentage between 20 and 100 (anything else is ignored). */
const WIDTH = /^(?:[2-9]\d|100)$/;
const CELL = /^(?:[5-9]|[1-9]\d|100)$/; // a column is 5-100% of the table
const cellWidth = (c: Element) => { const w = /(?:^|;)\s*width:\s*(\d{1,3})%/.exec(c.getAttribute("style") ?? "")?.[1]; return w && CELL.test(w) ? w : null; };
const imgWidth = (i: Element) => { const w = /(?:^|;)\s*width:\s*(\d{2,3})%/.exec(i.getAttribute("style") ?? "")?.[1]; return w && WIDTH.test(w) ? w : null; };
export const safeSrc = (s: unknown): s is string => typeof s === "string" && (!/^\s*([a-z][a-z0-9+.-]*:|\/\/)/i.test(s) || /^\s*data:image\/(png|jpe?g|gif|webp);/i.test(s));
const clean = (attrs: Attrs) => Object.fromEntries(Object.entries(attrs).filter(([, v]) => v != null && v !== "")) as Record<string, string>;

export const schema = new Schema({
  nodes: {
    // The header is always these five nodes, empty when unused, so its positions never shift. See HEAD / bodyStart.
    doc: { content: "title subtitle authors keywords headmeta section+" },
    // Head <meta>/<link> elements the editor has no field for (dc.description, DOI, license, rash.css ...), kept as JSON so
    // an imported paper exports with them. Hidden in the editor; read it through headExtras().
    headmeta: { atom: true, selectable: false, attrs: { items: { default: "" } },
      parseDOM: [{ tag: "div[data-rash-headmeta]", getAttrs: (d: HTMLElement) => ({ items: d.getAttribute("data-items") || "" }) }],
      toDOM: (n) => ["div", { "data-rash-headmeta": "", "data-items": n.attrs.items }] },
    title: { content: "text*", marks: "", defining: true,
      parseDOM: [{ tag: "h1[data-rash-title]" }], toDOM: () => ["h1", { "data-rash-title": "", class: "p-title" }, 0] },
    subtitle: { content: "text*", marks: "", defining: true,
      parseDOM: [{ tag: "p[data-rash-subtitle]" }], toDOM: () => ["p", { "data-rash-subtitle": "", class: "p-subtitle" }, 0] },
    // Comma-separated, like the keywords line in a printed paper; read it through paperMeta().
    keywords: { content: "text*", marks: "", defining: true,
      parseDOM: [{ tag: "p[data-rash-keywords]" }], toDOM: () => ["p", { "data-rash-keywords": "", class: "p-keywords" }, 0] },
    // Byline is a node (not a doc attribute) so it syncs through Yjs like everything else.
    authors: { content: "author*", defining: true,
      parseDOM: [{ tag: "p[data-rash-authors]" }], toDOM: () => ["p", { "data-rash-authors": "", class: "p-authors" }, 0] },
    // affiliations: one per line, kept as a plain string so it syncs through Yjs as-is. Read it through byline().
    author: { inline: true, atom: true,
      attrs: { name: { default: "" }, email: { default: "" }, orcid: { default: "" }, affiliations: { default: "" }, corresponding: { default: false }, roles: { default: "" } },
      parseDOM: [{ tag: "span[data-rash-author]", getAttrs: (d: HTMLElement) => ({ name: d.textContent, email: d.getAttribute("data-email") || "",
        orcid: d.getAttribute("data-orcid") || "", affiliations: d.getAttribute("data-affiliations") || "", corresponding: d.hasAttribute("data-corresponding"), roles: d.getAttribute("data-roles") || "" }) }],
      toDOM: (n) => ["span", { "data-rash-author": "", ...clean({ "data-email": n.attrs.email, "data-orcid": n.attrs.orcid,
        "data-affiliations": n.attrs.affiliations, "data-corresponding": n.attrs.corresponding ? "true" : null, "data-roles": n.attrs.roles }) }, n.attrs.name] },
    // RASH: every section starts with an <h1>; depth comes from nesting, not h2/h3.
    section: { content: "heading block* section*", defining: true,
      attrs: { id: { default: null }, role: { default: null } },
      parseDOM: [{ tag: "section", getAttrs: (d: HTMLElement) => ({ id: id(d), role: d.getAttribute("role") }) }],
      toDOM: (n) => ["section", clean(n.attrs), 0] },
    heading: { content: "inline*", defining: true,
      parseDOM: ["h1", "h2", "h3", "h4", "h5", "h6"].map((tag) => ({ tag })), toDOM: () => ["h1", 0] },
    paragraph: { group: "block", content: "inline*", parseDOM: [{ tag: "p" }], toDOM: () => ["p", 0] },
    // After paragraph: the first textblock in a group is what Enter splits into, and that must stay a paragraph.
    // Display formula: LaTeX text, as in RASH's <div class="display_formula"> or <p role="math">.
    // shortcut: written as <p role="math">; unverified against the RASH spec, which has used both forms.
    // An id makes the formula numbered in print (equation + \label) and referenceable.
    display_math: { group: "block", content: "text*", marks: "", code: true, attrs: { id: { default: null } },
      parseDOM: [{ tag: "div.display_formula", priority: 60, preserveWhitespace: "full", getAttrs: (d: HTMLElement) => ({ id: id(d) }) }, { tag: "p[role=math]", priority: 60, preserveWhitespace: "full", getAttrs: (d: HTMLElement) => ({ id: id(d) }) }],
      toDOM: (n) => ["p", clean({ role: "math", id: n.attrs.id }), 0] },
    horizontal_rule: { group: "block", parseDOM: [{ tag: "hr" }], toDOM: () => ["hr"] },
    blockquote: { group: "block", content: "paragraph+", parseDOM: [{ tag: "blockquote" }], toDOM: () => ["blockquote", 0] },
    code_block: { group: "block", content: "text*", marks: "", code: true,
      parseDOM: [{ tag: "pre", preserveWhitespace: "full" }], toDOM: () => ["pre", ["code", 0]] },
    bullet_list: { group: "block", content: "list_item+", parseDOM: [{ tag: "ul" }], toDOM: () => ["ul", 0] },
    ordered_list: { group: "block", content: "list_item+", parseDOM: [{ tag: "ol" }], toDOM: () => ["ol", 0] },
    list_item: { content: "paragraph block*", defining: true, attrs: { id: { default: null }, role: { default: null }, csl: { default: null } },
      // csl (CSL-JSON string) lives in the head as RDFa, never in the body: parseRASH sets data-csl, toDOM omits it.
      parseDOM: [{ tag: "li", getAttrs: (d: HTMLElement) => ({ id: id(d), role: d.getAttribute("role"), csl: d.getAttribute("data-csl") || null }) }],
      toDOM: (n) => ["li", clean({ id: n.attrs.id, role: n.attrs.role }), 0] },
    // RASH tables and listings are figures too: <figure><table|pre>…</…><figcaption>…</figcaption></figure>.
    // `comment`: ids of comments on the figure as a whole (an image or a listing cannot carry the comment mark that text does); written as data-comment="c-1 c-2".
    figure: { group: "block", content: "(image | table | code_block) figcaption", attrs: { id: { default: null }, comment: { default: null } },
      parseDOM: [{ tag: "figure", getAttrs: (d: HTMLElement) => ({ id: id(d), comment: d.getAttribute("data-comment") || null }) }], toDOM: (n) => ["figure", clean({ id: n.attrs.id, "data-comment": n.attrs.comment }), 0] },
    // `width` is a percentage of the text width (20-100), written as style="width:N%" on the img; unset = the style's default size. The image stays centered whatever the width.
    image: { atom: true, attrs: { src: { default: "" }, alt: { default: "" }, width: { default: null, validate: (v: unknown) => { if (v != null && !WIDTH.test(String(v))) throw new RangeError("Image width must be 20-100"); } } }, // checked by node.check(), so no client or agent can store anything else: the value goes straight into a style attribute
      // RASH wraps a figure's image in a <p>; this leaf rule keeps that <p> out of "paragraph".
      parseDOM: [
        { tag: "figure > p", priority: 60, getAttrs: (d: HTMLElement) => {
          const i = d.querySelector("img");
          return i ? { src: i.getAttribute("src"), alt: i.getAttribute("alt") || "", width: imgWidth(i) } : false;
        } },
        { tag: "img[src]", getAttrs: (d: HTMLElement) => ({ src: d.getAttribute("src"), alt: d.getAttribute("alt") || "", width: imgWidth(d) }) },
      ],
      toDOM: (n): DOMOutputSpec => ["p", ["img", { src: safeSrc(n.attrs.src) ? n.attrs.src : "", alt: n.attrs.alt, ...(WIDTH.test(String(n.attrs.width)) && { style: `width:${n.attrs.width}%` }) }]] }, // (also checked here: a node built without check() must not reach the style attribute)
    table: { content: "table_row+", isolating: true, parseDOM: [{ tag: "table" }], toDOM: () => ["table", ["tbody", 0]] },
    table_row: { content: "table_cell+", parseDOM: [{ tag: "tr" }], toDOM: () => ["tr", 0] },
    // `width`: the column's share of the table (5-100%), written as style="width:N%"; every cell of a column carries it.
    table_cell: { content: "inline*", isolating: true, attrs: { header: { default: false }, width: { default: null, validate: (v: unknown) => { if (v != null && !CELL.test(String(v))) throw new RangeError("Column width must be 5-100"); } } },
      parseDOM: [{ tag: "th", getAttrs: (d: HTMLElement) => ({ header: true, width: cellWidth(d) }) }, { tag: "td", getAttrs: (d: HTMLElement) => ({ width: cellWidth(d) }) }],
      toDOM: (n) => [n.attrs.header ? "th" : "td", CELL.test(String(n.attrs.width)) ? { style: `width:${n.attrs.width}%` } : {}, 0] },
    figcaption: { content: "inline*", parseDOM: [{ tag: "figcaption" }], toDOM: () => ["figcaption", 0] },
    text: { group: "inline" },
    hard_break: { group: "inline", inline: true, selectable: false, parseDOM: [{ tag: "br" }], toDOM: () => ["br"] },
  },
  marks: {
    link: { attrs: { href: {} }, inclusive: false,
      parseDOM: [{ tag: "a[href]", getAttrs: (d: HTMLElement) => safeHref(d.getAttribute("href")) && { href: d.getAttribute("href") } }],
      toDOM: (m) => ["a", { href: safeHref(m.attrs.href) ? m.attrs.href : "#" }, 0] },
    em: { parseDOM: [{ tag: "em" }, { tag: "i" }], toDOM: () => ["em", 0] },
    strong: { parseDOM: [{ tag: "strong" }, { tag: "b" }], toDOM: () => ["strong", 0] },
    underline: { parseDOM: [{ tag: "u" }], toDOM: () => ["u", 0] },
    // Formatting strikethrough (<s>), like bold. Not <del>: that reads as an edit, and suggest_del is the editor's own track-changes mark.
    strike: { parseDOM: [{ tag: "s" }, { tag: "strike" }], toDOM: () => ["s", 0] },
    sup: { excludes: "sub", parseDOM: [{ tag: "sup" }], toDOM: () => ["sup", 0] },
    sub: { excludes: "sup", parseDOM: [{ tag: "sub" }], toDOM: () => ["sub", 0] },
    code: { parseDOM: [{ tag: "code" }], toDOM: () => ["code", 0] },
    math: { parseDOM: [{ tag: "span[role=math]" }], toDOM: () => ["span", { role: "math" }, 0] },
    // Pending suggestions (track changes). Editor-only: serializeRASH writes them as JSON-LD "editing" annotations in the head, never as <ins>/<del> (RASH has neither).
    // Comment anchor, editor-only like the suggestion marks; the thread itself lives in the Y.Map "annotations".
    comment: { attrs: { id: {} }, inclusive: false, excludes: "",
      parseDOM: [{ tag: "span[data-comment]", getAttrs: (d: HTMLElement) => ({ id: d.getAttribute("data-comment") }) }],
      toDOM: (m) => ["span", { "data-comment": m.attrs.id }, 0] },
    suggest_ins: { attrs: { id: {}, by: { default: "" }, at: { default: "" }, agent: { default: false } }, inclusive: false, excludes: "suggest_ins suggest_del",
      parseDOM: [{ tag: "ins[data-suggest]", getAttrs: (d: HTMLElement) => ({ id: d.getAttribute("data-suggest"), by: d.getAttribute("data-by") || "", at: d.getAttribute("data-at") || "" }) }],
      toDOM: (m) => ["ins", { "data-suggest": m.attrs.id, "data-by": m.attrs.by, "data-at": m.attrs.at }, 0] },
    suggest_del: { attrs: { id: {}, by: { default: "" }, at: { default: "" }, agent: { default: false } }, inclusive: false, excludes: "suggest_ins suggest_del",
      parseDOM: [{ tag: "del[data-suggest]", getAttrs: (d: HTMLElement) => ({ id: d.getAttribute("data-suggest"), by: d.getAttribute("data-by") || "", at: d.getAttribute("data-at") || "" }) }],
      toDOM: (m) => ["del", { "data-suggest": m.attrs.id, "data-by": m.attrs.by, "data-at": m.attrs.at }, 0] },
  },
});
