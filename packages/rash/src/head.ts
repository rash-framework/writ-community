import type { Node as PMNode } from "prosemirror-model";
import { HttpError } from "./errors.ts";

// ---------- header ----------
/** Index of each header node in the doc; the body (sections) starts after them. */
export const HEAD = { title: 0, subtitle: 1, authors: 2, keywords: 3, meta: 4 } as const;
export const bodyStart = (doc: PMNode) => headPos(doc, Object.keys(HEAD).length) - 1;
/** Position just inside a header node. */
export const headPos = (doc: PMNode, i: number) => { let pos = 1; for (let j = 0; j < i; j++) pos += doc.child(j).nodeSize; return pos; };
// RASH puts the subtitle in <title>, after this separator.
export const SUBTITLE = " -- ";

export function paperMeta(doc: PMNode) {
  return {
    title: doc.child(HEAD.title).textContent.trim(),
    subtitle: doc.child(HEAD.subtitle).textContent.trim(),
    // shortcut: a keyword containing a comma (from imported RASH) splits in two; use keyword chips if that matters.
    keywords: [...new Set(doc.child(HEAD.keywords).textContent.split(/[,;]/).map((k) => k.trim()).filter(Boolean))],
  };
}

// ---------- head metadata with no field of its own ----------
export type HeadItem = { tag: "meta" | "link"; attrs: Record<string, string> };
/**
 * Trust boundary: only <meta>/<link> with plain attribute names, no event handlers and no script-like URLs. Also no
 * <meta http-equiv> (refresh redirects the reader) and no link that loads a resource (stylesheet, preload, icon...) from another origin.
 */
const LOADS = /\b(stylesheet|preload|prefetch|modulepreload|icon|import|preconnect|dns-prefetch|prerender|manifest|apple-touch-icon|mask-icon|pingback)\b/i, REMOTE = /^\s*([a-z][a-z0-9+.-]*:|\/\/)/i;
export const cleanItems = (raw: unknown): HeadItem[] => (Array.isArray(raw) ? raw : []).flatMap((i: any) => {
  if (!((i?.tag === "meta" || i?.tag === "link") && i.attrs && typeof i.attrs === "object")) return [];
  const attrs = Object.fromEntries(Object.entries(i.attrs).filter(([k, v]) => /^[a-z][\w:.-]*$/i.test(k) && !/^on/i.test(k) && typeof v === "string" && !/^\s*(javascript|data|vbscript):/i.test(v))) as Record<string, string>;
  if (i.tag === "meta" && Object.keys(attrs).some((k) => k.toLowerCase() === "http-equiv")) return [];
  if (i.tag === "link" && LOADS.test(attrs.rel ?? "") && REMOTE.test(attrs.href ?? "")) return [];
  return [{ tag: i.tag, attrs }];
});
export function headExtras(doc: PMNode): HeadItem[] {
  try { return cleanItems(JSON.parse(String(doc.child(HEAD.meta).attrs.items) || "[]")); } catch { return []; }
}

/**
 * Paper-level fields RASH has no element for. They are stored as generic <meta>/<link> with RDFa, which the RASH grammar
 * allows, so they round-trip. Each is listed in packages/rash/RASH-GAPS.md for the fork.
 */
export const HEAD_FIELDS = {
  date: { tag: "meta", key: "property", is: "dcterms:issued", value: "content" },
  doi: { tag: "meta", key: "property", is: "prism:doi", value: "content" },
  license: { tag: "link", key: "rel", is: "license", value: "href" },
  type: { tag: "meta", key: "property", is: "dcterms:type", value: "content" },
  language: { tag: "meta", key: "property", is: "dcterms:language", value: "content" },
} as const;
export type HeadField = keyof typeof HEAD_FIELDS;
const isField = (i: HeadItem, f: (typeof HEAD_FIELDS)[HeadField]) => i.tag === f.tag && i.attrs[f.key] === f.is;
export const headField = (doc: PMNode, k: HeadField) => { const f = HEAD_FIELDS[k]; return headExtras(doc).find((i) => isField(i, f))?.attrs[f.value] ?? ""; };
/** New value for the headmeta node's `items` attribute with field `k` set (removed when blank). */
export function withHeadField(doc: PMNode, k: HeadField, value: string) {
  const f = HEAD_FIELDS[k], rest = headExtras(doc).filter((i) => !isField(i, f));
  if (value.trim()) rest.push({ tag: f.tag, attrs: { [f.key]: f.is, [f.value]: value } });
  return rest.length ? JSON.stringify(rest) : "";
}

/**
 * Fields a venue style adds (e.g. venue.volume), and which style the paper targets (`style`). Stored as <meta property="writ:NAME">
 * in the head, so they round-trip, travel with the paper, and every other style and export simply ignores them.
 */
const venueProp = (name: string) => `writ:${name}`;
export const venueField = (doc: PMNode, name: string) => headExtras(doc).find((i) => i.tag === "meta" && i.attrs.property === venueProp(name))?.attrs.content ?? "";
/** New value for the headmeta node's `items` attribute with venue field `name` set (removed when blank). */
export function withVenueField(doc: PMNode, name: string, value: string) {
  if (!/^[\w.-]+$/.test(name)) throw new HttpError(400, `Bad venue field name "${name}"`);
  const rest = headExtras(doc).filter((i) => !(i.tag === "meta" && i.attrs.property === venueProp(name)));
  if (value.trim()) rest.push({ tag: "meta", attrs: { property: venueProp(name), content: value } });
  return rest.length ? JSON.stringify(rest) : "";
}

/** CRediT contributor roles (https://credit.niso.org). RASH has no markup for them; see packages/rash/RASH-GAPS.md. */
export const CREDIT_ROLES = ["Conceptualization", "Data curation", "Formal analysis", "Funding acquisition", "Investigation", "Methodology", "Project administration",
  "Resources", "Software", "Supervision", "Validation", "Visualization", "Writing – original draft", "Writing – review & editing"];

// ---------- byline ----------
export const ORCID_URL = /^https?:\/\/orcid\.org\//i;
export type Author = { name: string; email: string; orcid: string; affiliations: string[]; refs: number[]; corresponding: boolean; roles: string[] };

/** Named authors in order, and the affiliations they share, numbered by first appearance (refs are 1-based). */
export function byline(doc: PMNode) {
  const affiliations: string[] = [], authors: Author[] = [];
  doc.child(HEAD.authors).forEach((n) => {
    const name = String(n.attrs.name).trim();
    if (!name) return; // a chip still being filled in
    const own = [...new Set(String(n.attrs.affiliations).split("\n").map((a) => a.trim()).filter(Boolean))];
    for (const a of own) if (!affiliations.includes(a)) affiliations.push(a);
    authors.push({ name, email: String(n.attrs.email).trim(), orcid: String(n.attrs.orcid).trim().replace(ORCID_URL, ""),
      affiliations: own, refs: own.map((a) => affiliations.indexOf(a) + 1), corresponding: !!n.attrs.corresponding,
      roles: [...new Set(String(n.attrs.roles).split(",").map((r) => r.trim()).filter(Boolean))] });
  });
  return { authors, affiliations };
}
