// Blind review: a paper that does not say who wrote it. DOM-only (a browser Document or linkedom's), so the server's LaTeX and PDF
// exports and the editor's RASH export strip the same things. Ids: Writ writes #author_1 and #affiliation_1, RASH 0.7 #author-1 and #organization-1.
const WHO = 'meta[name="dc.creator"], meta[name="citation_author"], [about^="#author"], [about^="#affiliation"], [about^="#organization"], [role="doc-acknowledgements"]';

/** Removes the authors (names, emails, ORCIDs, affiliations) and the acknowledgements from `doc`, in place. */
export const anonymize = (doc: Document) => doc.querySelectorAll(WHO).forEach((e) => e.remove());
