import { Schema, Fragment, Mark, DOMParser as PMParser, DOMSerializer, type Node as PMNode, type DOMOutputSpec } from "prosemirror-model";
import { win } from "./dom.ts";
import { schema } from "./schema.ts";
import { SUBTITLE, ORCID_URL, cleanItems } from "./head.ts";
import { applyAnnotations, type Annotation } from "./annotations.ts";
import type { SuggestionOrphan } from "./suggest.ts";
import { sanitizeDoc, sanitizeFragment } from "./sanitize.ts";

// ---------- RASH HTML -> doc ----------
export const parseRASH = (html: string): PMNode => parseRASHWithSuggestions(html).doc;

/** parseRASH plus the suggestions (head JSON-LD "editing" annotations) that could not be placed back in the text. */
export function parseRASHWithSuggestions(html: string): { doc: PMNode; orphans: SuggestionOrphan[]; annotations: Record<string, Annotation> } {
  const dom = new win.DOMParser().parseFromString(html, "text/html");
  const line = (tag: string, attr: string, text: string) => {
    const e = dom.createElement(tag);
    e.setAttribute(attr, "");
    e.textContent = text;
    return e;
  };
  const [main, ...sub] = dom.title.split(SUBTITLE);
  const title = line("h1", "data-rash-title", main), subtitle = line("p", "data-rash-subtitle", sub.join(SUBTITLE));
  const keywords = line("p", "data-rash-keywords", [...dom.querySelectorAll('meta[property="prism:keyword"]')].map((m) => m.getAttribute("content")).join(", "));
  const authors = dom.createElement("p");
  authors.setAttribute("data-rash-authors", "");
  // RASH ties a person's email, ORCID and affiliations to their dc.creator <meta> through a shared `about`.
  const rdfa = [...dom.querySelectorAll("[about]")];
  const about = (subject: string | null, property: string) => !subject ? [] : rdfa.filter((e) => e.getAttribute("about") === subject && e.getAttribute("property") === property);
  for (const m of dom.querySelectorAll('meta[name="dc.creator"]')) {
    const who = m.getAttribute("about");
    const span = dom.createElement("span");
    span.setAttribute("data-rash-author", "");
    span.textContent = m.getAttribute("content");
    span.setAttribute("data-email", about(who, "schema:email")[0]?.getAttribute("content") ?? (who?.startsWith("mailto:") ? who.slice(7) : ""));
    // sameAs can be any profile (homepage, Wikidata); only an orcid.org one is the ORCID.
    const orcid = about(who, "schema:sameAs").map((l) => l.getAttribute("href") ?? "").find((h) => ORCID_URL.test(h));
    span.setAttribute("data-orcid", orcid?.replace(ORCID_URL, "") ?? "");
    span.setAttribute("data-affiliations", about(who, "schema:affiliation")
      .map((l) => about(l.getAttribute("href"), "schema:name")[0]?.getAttribute("content") ?? "").join("\n"));
    if (about(who, "schema:contactPoint").length) span.setAttribute("data-corresponding", "true");
    span.setAttribute("data-roles", about(who, "schema:roleName").map((r) => r.getAttribute("content")).join(","));
    authors.append(span);
  }
  // Keep head metadata we don't model. Skipped: what the editor writes itself (charset, viewport, creators and their
  // RDFa subjects, keywords). <script> and <style> are dropped on purpose.
  const subjects = new Set([...dom.querySelectorAll('meta[name="dc.creator"]')].map((m) => m.getAttribute("about")).filter(Boolean));
  for (const l of rdfa) if (l.getAttribute("property") === "schema:affiliation" && subjects.has(l.getAttribute("about"))) subjects.add(l.getAttribute("href"));
  const extras = [...dom.head.children].filter((e) => /^(meta|link)$/i.test(e.tagName) && !e.hasAttribute("charset") && !["viewport", "dc.creator"].includes(e.getAttribute("name") ?? "") && !e.getAttribute("name")?.startsWith("citation_") // derived on export
    && e.getAttribute("property") !== "prism:keyword" && e.getAttribute("property") !== "writ:csl" && !subjects.has(e.getAttribute("about")))
    .map((e) => ({ tag: e.tagName.toLowerCase(), attrs: Object.fromEntries([...e.attributes].map((a) => [a.name, a.value])) }));
  // Bibliography CSL-JSON: <meta about="#bN" property="writ:csl" content="{…}"/>, matched to its <li id>; orphans and bad JSON are dropped.
  const csl = new Map<string, string>();
  for (const m of dom.querySelectorAll('meta[property="writ:csl"]')) {
    const v = m.getAttribute("content") ?? "";
    try { const o = JSON.parse(v); if (o && typeof o === "object" && !Array.isArray(o)) csl.set((m.getAttribute("about") ?? "").replace(/^#/, ""), JSON.stringify(o)); } catch {}
  }
  for (const li of dom.querySelectorAll("li[id]")) if (csl.has(li.id)) li.setAttribute("data-csl", csl.get(li.id)!);
  const headmeta = dom.createElement("div");
  headmeta.setAttribute("data-rash-headmeta", "");
  headmeta.setAttribute("data-items", extras.length ? JSON.stringify(cleanItems(extras)) : "");
  dom.body.prepend(title, subtitle, authors, keywords, headmeta);
  const r = applyAnnotations(PMParser.fromSchema(schema).parse(dom.body), dom.querySelector("script#annotations")?.textContent ?? "");
  return { ...r, doc: sanitizeDoc(r.doc) };
}

/** Parse an HTML fragment (e.g. one <section> from an agent) into nodes that fit the doc. */
export function parseFragment(html: string) {
  // An inert document: setting innerHTML on a live document's element starts loading <img src onerror=...> even when detached.
  const box = new win.DOMParser().parseFromString(`<!doctype html><html><body>${html}</body></html>`, "text/html").body;
  return sanitizeFragment(PMParser.fromSchema(schema).parseSlice(box).content);
}
