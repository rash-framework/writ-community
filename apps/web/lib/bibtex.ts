import { parse } from "@retorquere/bibtex-parser/js"; // pure TS, no wasm init: decodes TeX accents, @string, month, structured names
import type { Csl } from "@writeditor/rash";
import { doiSourceOrder } from "./doi-sources.ts";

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

/** A DOI as typed or pasted: "10.x/…", a doi.org link (http(s), dx.), "doi:" or "DOI: ", %-encoded, with trailing punctuation. */
export function normalizeDoi(input: string): string {
  let d = input.trim();
  try { d = decodeURIComponent(d); } catch { /* not %-encoded */ }
  d = d.replace(/^(?:doi:\s*|(?:https?:\/\/)?(?:dx\.)?doi\.org\/)/i, "").trim().replace(/[.,;]+$/, "");
  if (!/^10\.\d{4,9}\/\S+$/.test(d)) throw new Error("Not a DOI (expected 10.xxxx/…)");
  return d;
}
const doiPath = (d: string) => d.split("/").map(encodeURIComponent).join("/"); // "/" kept; #, ?, <, > (old Wiley DOIs) escaped
const dateParts = (s?: string | null) => { const p = (s ?? "").split("-").map(Number).filter((n) => n > 0); return p.length ? { "date-parts": [p] } : undefined; };
const defined = (c: Csl): Csl => { for (const k of Object.keys(c)) if (c[k] === undefined) delete c[k]; return c; };

// OpenCitations Meta: one record per DOI; people as "Family, Given [ids]; …", venue and publisher with their ids in brackets.
const OC_TYPES: Record<string, string> = { "journal article": "article-journal", "book chapter": "chapter", book: "book", "proceedings article": "paper-conference", dataset: "dataset", report: "report", dissertation: "thesis", "web content": "webpage" };
const noIds = (s = "") => s.replace(/\s*\[[^\]]*\]/g, "").trim();
const ocNames = (s = ""): Name[] | undefined => {
  const l = s.split(";").map(noIds).filter(Boolean).map((n): Name => { const i = n.indexOf(","); return i < 0 ? { literal: n } : { family: n.slice(0, i).trim(), given: n.slice(i + 1).trim() }; });
  return l.length ? l : undefined;
};
function fromOpenCitations(body: unknown, doi: string): Csl | null {
  const r = Array.isArray(body) ? (body[0] as Record<string, string> | undefined) : undefined; // [] when Meta does not know the DOI
  if (!r?.title) return null;
  return defined({ type: OC_TYPES[r.type] ?? "article", title: r.title, author: ocNames(r.author), editor: ocNames(r.editor), "container-title": noIds(r.venue) || undefined, publisher: noIds(r.publisher) || undefined, volume: r.volume || undefined, issue: r.issue || undefined, page: r.page || undefined, issued: dateParts(r.pub_date), DOI: doi });
}

// OpenAlex: a work; authors by full display name only (the family name is taken as the last word).
const OA_TYPES: Record<string, string> = { article: "article-journal", "book-chapter": "chapter", book: "book", dataset: "dataset", dissertation: "thesis", report: "report", preprint: "article", review: "review", letter: "article-journal", editorial: "article-journal" };
type OaWork = { title?: string | null; display_name?: string | null; type?: string; publication_date?: string; authorships?: { author?: { display_name?: string } }[]; primary_location?: { source?: { display_name?: string } | null } | null; biblio?: { volume?: string | null; issue?: string | null; first_page?: string | null; last_page?: string | null } };
function fromOpenAlex(body: unknown, doi: string): Csl | null {
  const w = (body ?? {}) as OaWork, title = w.title ?? w.display_name;
  if (!title) return null;
  const b = w.biblio ?? {}, first = b.first_page ?? "", last = b.last_page ?? "";
  const authors = (w.authorships ?? []).map((a) => a.author?.display_name).filter((n): n is string => !!n).map(person);
  return defined({ type: OA_TYPES[w.type ?? ""] ?? "article", title, author: authors.length ? authors : undefined, "container-title": w.primary_location?.source?.display_name ?? undefined, volume: b.volume ?? undefined, issue: b.issue ?? undefined, page: first && last && last !== first ? `${first}-${last}` : first || undefined, issued: dateParts(w.publication_date), DOI: doi });
}

// doi.org: content negotiation, answered by the DOI's registration agency (Crossref, DataCite, …) in CSL-JSON.
function fromDoiOrg(body: unknown, doi: string): Csl | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const o = body as Csl & { id?: unknown }, csl = { ...o, DOI: o.DOI ?? doi } as Csl & { id?: unknown };
  delete csl.id;
  return { ...csl, title: flat(csl.title), "container-title": flat(csl["container-title"]) || undefined };
}

/** The services a DOI can be asked to, by the names DOI_SOURCES uses (lib/doi-sources.ts). All from the browser, so each request shows in its network tab; only the DOI is sent. */
const DOI_SOURCES: Record<string, { name: string; url: (doi: string) => string; accept: string; read: (body: unknown, doi: string) => Csl | null }> = {
  opencitations: { name: "OpenCitations", url: (d) => `https://api.opencitations.net/meta/v1/metadata/doi:${doiPath(d)}`, accept: "application/json", read: fromOpenCitations },
  openalex: { name: "OpenAlex", url: (d) => `https://api.openalex.org/works/doi:${doiPath(d)}?select=title,display_name,type,publication_date,authorships,primary_location,biblio`, accept: "application/json", read: fromOpenAlex },
  "doi.org": { name: "doi.org", url: (d) => `https://doi.org/${doiPath(d)}`, accept: "application/vnd.citationstyles.csl+json", read: fromDoiOrg },
};
/** The display names of the services in `order`, e.g. for "Looking up on OpenCitations, OpenAlex…". */
export const doiSourceNames = (order = doiSourceOrder()) => order.flatMap((id) => DOI_SOURCES[id]?.name ?? []);

/** A reference for a DOI from the first service in `order` (the server's DOI_SOURCES) that knows it, named in `source`. When none does, the error says what each one answered. */
export async function doiLookup(input: string, f: typeof fetch = fetch, order = doiSourceOrder()): Promise<Ref & { source: string }> {
  const doi = normalizeDoi(input), tried: string[] = [];
  for (const s of order.flatMap((id) => DOI_SOURCES[id] ?? [])) {
    try {
      const r = await f(s.url(doi), { headers: { Accept: s.accept }, signal: AbortSignal.timeout(8000) }); // a slow service must not hold up the next
      const csl = r.ok ? s.read(await r.json().catch(() => null), doi) : null;
      if (csl) return { ...ref(csl), source: s.name };
      tried.push(`${s.name}: ${r.ok ? "not found" : r.status}`);
    } catch (e) { tried.push(`${s.name}: ${(e as Error).name === "TimeoutError" ? "no answer" : "unreachable"}`); } // unreachable: offline, or blocked (an extension, a network filter)
  }
  throw new Error(`DOI not found (${tried.join(" · ")})`);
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
