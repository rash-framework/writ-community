// Which services a DOI lookup asks, and in which order: DOI_SOURCES in the root .env, comma separated, read when the web app starts
// (no rebuild). layout.tsx writes the order on <html> (data-writ-doi-sources), where the browser reads it, like lib/urls.ts.
// Unknown names are skipped; unset, or nothing known, means all of them in the default order below.
export const DOI_SOURCE_NAMES = ["opencitations", "openalex", "doi.org"];

/** The configured order: from this server's env, or in the browser from the page. */
export function doiSourceOrder(setting = typeof document === "undefined" ? process.env.DOI_SOURCES : document.documentElement.dataset.writDoiSources): string[] {
  const picked = [...new Set((setting ?? "").split(",").map((s) => s.trim().toLowerCase()).filter((s) => DOI_SOURCE_NAMES.includes(s)))];
  return picked.length ? picked : DOI_SOURCE_NAMES;
}
