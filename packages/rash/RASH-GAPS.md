# RASH gaps

RASH takes precedence. Where it has no markup for something, we use the closest thing its grammar allows and list it here, for the RASH fork.
Source: `grammar/rash.rnc` v0.6.1 in https://github.com/essepuntato/rash (the documentation page says 0.6.3; the grammar wins).

## No markup in RASH (we use generic `<meta>`/`<link>` + RDFa, which the grammar permits)

| Need | What we write | Where |
|---|---|---|
| Publication date | `<meta property="dcterms:issued" content="2026-11-12"/>` | `HEAD_FIELDS` in `packages/rash/src/index.ts` |
| DOI | `<meta property="prism:doi" content="10.…"/>` | same |
| License | `<link rel="license" href="https://…"/>` | same |
| Article type | `<meta property="dcterms:type" content="Research article"/>` | same |
| Language | `<meta property="dcterms:language" content="en"/>` (RASH only permits `lang`, no documented declaration) | same |
| ORCID | `<link about="#author_1" property="schema:sameAs" href="https://orcid.org/…"/>` | `serializeRASH` |
| Corresponding author | `<meta about="#author_1" property="schema:contactPoint" content="corresponding author"/>` | `serializeRASH` |
| CRediT contributor roles | one `<meta about="#author_1" property="schema:roleName" content="Conceptualization"/>` per role | `CREDIT_ROLES`, `serializeRASH` |
| Funding, competing interests, data availability | plain `<section id="funding">` etc. with an `<h1>`; a `section` cannot carry a role in the grammar | `addStatement` in `apps/web/lib/editor.ts` |
| Bibliography entry as CSL-JSON | `<meta about="#b1" property="writ:csl" content="{CSL-JSON}"/>` in the head, one per `doc-biblioentry` (body stays plain `<li>`; orphans and invalid JSON dropped on parse) | `cslOf`, `serializeRASH`, `parseRASH` |
| Suggestions (track changes) | RASH has no `<ins>`/`<del>`: the body keeps the original text and the head carries `<script type="application/ld+json" id="annotations">`, a W3C Web Annotation `@graph` (motivation `editing`, TextQuoteSelector); unplaceable quotes are reported as orphans | `serializeRASH`, `parseRASHWithSuggestions` |
| Comments and replies | Same `annotations` script: motivation `commenting` (TextQuoteSelector, re-anchored on import as `comment` marks; unplaceable ones reported as orphans) and `replying` (`target.id` = comment or suggestion id); agent suggestions carry `creator.type` "Software". Body never holds comment markup | `serializeRASH(doc, annotations)`, `parseRASHWithSuggestions`, `comments`, `threads`, `discussion` |
| Google Scholar tags | `<meta name="citation_title|citation_author|citation_publication_date|citation_doi|citation_language|citation_keywords">`, derived on export, never stored | `scholar` in `serializeRASH` |

Also missing in RASH, not implemented: received/accepted dates, volume/issue/pages, copyright holder, funder and grant id, ethics approval,
structured affiliations (RASH has one comma-separated string), equation numbers, `thead`/`tbody`, heading levels beyond `h1`.

## Where we deviate from the grammar today (to fix, not yet changed)

- Display formulas export as `<p role="math">…</p>`. RASH's formula box is `<figure><p><span role="math">…</span></p></figure>` (no caption).
- `<hr/>` (horizontal rule) is not a RASH element.
- Footnotes are `<li role="doc-endnote">` in an `<ol>`; RASH has `<section role="doc-endnotes"><section role="doc-endnote">…</section></section>`.
- RASH requires `prefix` on `<html>` to contain `schema:` and `prism:`; the export now adds it (with `dcterms:`).
