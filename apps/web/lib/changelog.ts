// Newest first. Add an entry before every `pnpm release`; CI fails a tag whose version has no entry here.
export const CHANGELOG: { version: string; notes: string[] }[] = [
  { version: "0.1.1", notes: [
    "Nothing changes in the editor: the repository no longer tracks local agent settings (.claude/).",
  ] },
  { version: "0.1.0", notes: [
    "First public release of Writ Community: an HTML-first WYSIWYG editor for scientific articles, based on RASH.",
    "Write with co-authors live; every change is attributed, and History shows who changed what.",
    "Comments and suggesting mode, references with citations, figures, tables, formulas and footnotes.",
    "Import LaTeX and Word; export RASH, LaTeX and PDF.",
    "Connect your own agents through MCP or plain HTTP, and use AI in the sidebar with your own key.",
    "Self-hosted: built-in accounts, one container, settings in one .env file.",
  ] },
];

export const VERSION = CHANGELOG[0].version;

/** A new GitHub issue, with the version and page filled in. */
export const reportIssueHref = (page: string) =>
  `https://github.com/rash-framework/writ-community/issues/new?body=${encodeURIComponent(`\n\n---\nWrit v${VERSION}\n${page}`)}`;
