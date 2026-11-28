import { parse } from "@retorquere/bibtex-parser/js"; // pure TS, no wasm init: decodes TeX accents, @string, month, structured names
import type { Csl } from "@writeditor/rash";

/** An importable reference: CSL-JSON plus its one-line text ("Authors (year). Title. Venue, vol(issue), pages. https://doi.org/…"). */
export type Ref = { key: string; csl: Csl; text: string };

const TYPES: Record<string, string> = { article: "article-journal", inproceedings: "paper-conference", conference: "paper-conference", book: "book", incollection: "chapter", inbook: "chapter", phdthesis: "thesis", mastersthesis: "thesis", thesis: "thesis", techreport: "report", online: "webpage", misc: "document" };
const flat = (v: unknown): string => (Array.isArray(v) ? v.map(flat).join(" and ") : typeof v === "string" ? v : "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim().normalize("NFC"); // the parser emits base letter + combining accent
type Name = { family?: string; given?: string; literal?: string };
const names = (v: unknown): Name[] | undefined => {
  const l = (Array.isArray(v) ? v : []).map((n: { lastName?: string; firstName?: string; name?: string }): Name => n.name ? { literal: flat(n.name) } : { family: flat(n.lastName), given: flat(n.firstName) });
  return l.length ? l : undefined;
};
const who = (n: Name) => n.literal ?? [n.family, n.given].filter(Boolean).join(", ");

/** The reference line shown in the list and stored as the entry text. */
export function cslText(c: Csl): string {
  const s = (k: string) => (typeof c[k] === "string" || typeof c[k] === "number" ? String(c[k]) : "");
  const authors = ((c.author as Name[]) ?? []).map(who).join("; ");
  const year = String((c.issued as { "date-parts"?: unknown[][] } | undefined)?.["date-parts"]?.[0]?.[0] ?? "");
  const vol = s("volume") && s("volume") + (s("issue") ? `(${s("issue")})` : ""), pages = s("page");
  const venue = [s("container-title") || s("publisher"), vol, pages && (vol ? "" : "pp. ") + pages].filter(Boolean).join(", ");
  const link = s("DOI") ? `https://doi.org/${s("DOI")}` : s("URL");
  return [authors && authors + (year ? ` (${year}).` : "."), !authors && year ? `(${year}).` : "", (s("title") || s("note")).replace(/\.$/, "") + ".", venue && venue + ".", link]
    .filter((x) => x && x !== ".").join(" ");
}

const ref = (csl: Csl): Ref => ({ key: String(csl["citation-key"] ?? ""), csl, text: cslText(csl) });

export function parseBibtex(src: string): Ref[] {
  const out: Ref[] = [];
  for (const { type, key, fields: f } of parse(src).entries) {
    const g = (k: string) => flat(f[k]) || undefined;
    const date = g("date") ?? g("year"), y = parseInt(date ?? "", 10);
    const csl: Csl = {
      "citation-key": key, type: TYPES[type] ?? "document",
      title: g("title") ?? g("howpublished") ?? g("note"), // untitled @misc entries keep their howpublished/note
      author: names(f.author), editor: names(f.editor),
      "container-title": g("journal") ?? g("booktitle"), publisher: g("publisher") ?? g("institution") ?? g("school"),
      volume: g("volume"), issue: g("number"), page: g("pages"), DOI: g("doi"), URL: g("url"), ISBN: g("isbn"),
      issued: y ? { "date-parts": [[y]] } : undefined,
    };
    for (const k of Object.keys(csl)) if (csl[k] === undefined) delete csl[k];
    if (csl.title) out.push(ref(csl));
  }
  return out;
}

const fromCsl = (o: Csl & { id?: unknown }): Ref => {
  const { id, ...csl } = o; // CSL-JSON sources put their item key in id; keep it as the citation key when none is given
  csl["citation-key"] ??= typeof id === "string" ? id : undefined;
  if (csl["citation-key"] === undefined) delete csl["citation-key"];
  return ref(csl);
};

/** CSL-JSON for a DOI by content negotiation at doi.org (nothing but the DOI is sent). */
export async function doiLookup(doi: string, f: typeof fetch = fetch): Promise<Ref> {
  const d = doi.trim().replace(/^(https?:\/\/(dx\.)?doi\.org\/|doi:)/i, "");
  if (!/^10\.\d{4,9}\/[^\s]+$/.test(d)) throw new Error("Not a DOI (expected 10.xxxx/…)");
  const r = await f(`https://doi.org/${encodeURI(d)}`, { headers: { Accept: "application/vnd.citationstyles.csl+json" } });
  if (!r.ok) throw new Error(r.status === 404 ? "DOI not found" : `DOI lookup failed (${r.status})`);
  const o = await r.json();
  const csl = { ...o, DOI: o.DOI ?? d } as Csl & { id?: unknown };
  delete csl.id;
  return ref({ ...csl, title: flat(csl.title), "container-title": flat(csl["container-title"]) || undefined });
}

const INITIALS = /^(?:[A-Z]\.?[\s-]*)+$/;
const person = (t: string): Name => { const w = t.split(/\s+/); return w.length > 1 ? { family: w.at(-1), given: w.slice(0, -1).join(" ") } : { literal: t }; };
/** Best-effort CSL-JSON from a pasted reference line (APA-like: "Authors (year). Title. Venue, vol(issue), pages. doi"). The form lets the user fix what it got wrong. */
export function parseCitation(raw: string): Csl {
  let t = raw.replace(/[*_]/g, "").replace(/\s+/g, " ").trim();
  const csl: Csl = {};
  const doi = t.match(/10\.\d{4,9}\/[^\s"<>]+/)?.[0].replace(/[.,;)\]]+$/, "");
  if (doi) { csl.DOI = doi; t = t.replace(/(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)?10\.\d{4,9}\/[^\s"<>]+/i, ""); }
  const url = t.match(/https?:\/\/[^\s"<>]+/)?.[0].replace(/[.,;)\]]+$/, "");
  if (url) { csl.URL = url; t = t.replace(url, ""); }
  t = t.replace(/\s*(Available at|Retrieved from|URL)[:\s]*$/i, "").trim();
  const ym = t.match(/\((\d{4})[a-z]?\)/) ?? t.match(/\b(1[5-9]\d\d|20\d\d)\b/);
  let head = t, rest = t;
  if (ym) { csl.issued = { "date-parts": [[Number(ym[1])]] }; head = t.slice(0, ym.index); rest = t.slice(ym.index! + ym[0].length); }
  else { const i = t.search(/\.\s/); head = i > 0 ? t.slice(0, i + 1) : ""; rest = t.slice(head.length); }
  const toks = head.replace(/\bet al\.?/i, "").replace(/[\s(]+$/, "").split(/\s*(?:;|&|\band\b|,)\s*/).map((x) => x.trim()).filter(Boolean);
  const au: Name[] = [];
  for (let i = 0; i < toks.length; i++) {
    if (toks[i + 1] && INITIALS.test(toks[i + 1]) && !INITIALS.test(toks[i])) au.push({ family: toks[i], given: toks[++i] });
    else au.push(person(toks[i]));
  }
  if (au.length && (ym || /,|&|\band\b/.test(head))) csl.author = au;
  const [title = "", ...more] = rest.replace(/^[\s.,;:)\-–]+/, "").split(/\.\s+/);
  csl.title = title.replace(/\.$/, "").trim() || raw.trim();
  let venue = more.join(". ").replace(/^In:?\s+/i, "").trim();
  const vi = venue.match(/,?\s*(\d+)\s*(?:\((\w+)\))?\s*(?:,|:)\s*(?:pp?\.\s*)?(\d+\s*[–-]\s*\d+|\d+)/) ?? venue.match(/,?\s*(?:pp?\.\s*)(\d+\s*[–-]\s*\d+)/);
  if (vi) { if (vi.length > 3) { csl.volume = vi[1]; if (vi[2]) csl.issue = vi[2]; csl.page = vi[3].replace(/\s/g, "").replace("-", "–"); } else csl.page = vi[1].replace(/\s/g, "").replace("-", "–"); venue = venue.slice(0, vi.index); }
  venue = venue.replace(/[\s.,;:]+$/, "");
  if (venue) csl["container-title"] = venue;
  csl.type = venue ? "article-journal" : "document";
  return csl;
}
