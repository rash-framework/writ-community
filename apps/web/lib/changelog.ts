// Newest first. Add an entry before every `pnpm release`; CI fails a tag whose version has no entry here.
export const CHANGELOG: { version: string; notes: string[] }[] = [
  { version: "0.1.11", notes: [
    "An open paper keeps saving when its owner shares it, changes a role or removes someone. Before, every tab on that paper looked online but stopped saving until it was reloaded. A tab whose account was removed, or whose password was changed, now goes to the sign-in page within seconds.",
  ] },
  { version: "0.1.10", notes: [
    "Export as a PDF in the RASH style prints the page as it looks in Writ, with RASH's own CSS, instead of going through LaTeX. It downloads as a .pdf file; the other styles still give a .zip with the PDF and its LaTeX source.",
    "Export and the Style picker offer only the styles rocs can compile to a PDF: a style whose LaTeX class is missing (Cambridge, for now) is hidden. A paper already in such a style keeps it in the picker.",
    "New comments and replies reach the inbox of everyone else on the paper.",
    "Opening a paper that does not exist or is not shared with you says so on your papers list; a session that ended asks you to sign in again, instead of reporting a wrong password.",
    "Downloads are named after the paper's title.",
    "Commenters can select text and comment on it again; editing an author or a figure while a co-author types above it changes the right one.",
    "The server's database can be backed up while people write: a backup no longer makes an edit fail.",
  ] },
  { version: "0.1.9", notes: [
    "The arXiv style is ready: export a paper as an arXiv PDF or LaTeX through rocs, laid out as PRIMEarxiv (paper styles 0.1.1), with numbered references, formula boxes that never float and e-mails on lines of at most 80 characters.",
    "The PDF and the LaTeX now match: on the 5 RASH papers, the LaTeX laid out as the browser's PDF has the same page count (3, 4, 4, 11, 17), every word on the same page and 96–100% of its line ends. The table is in the rocs README.",
    "Sign in with GitHub or ORCID (optional, like Discord): each opens the existing account with the same verified email. ORCID needs that email to be public on the ORCID record.",
    "Accounts moved from another service keep their password: bcrypt hashes (Supabase and most others) sign in, and become Writ's own on the first right sign-in.",
    "Extensions: WRIT_EXTENSIONS loads modules that add sign-in services, other imported password formats, routes on a paper, chat models the server runs (listed in the sidebar, no key needed) or history filters, without forking Writ. A missing or failing extension stops the server.",
    "In Writ Community, compose gives rocs the arXiv class files that can't ship in git from a rash-framework/styles checkout: clone it to ./styles, or point ROCS_STYLES_DIR at one.",
  ] },
  { version: "0.1.8", notes: [
    "One build serves any host: PUBLIC_API_URL and PUBLIC_COLLAB_URL, where browsers reach the server, are read when the web app starts instead of being baked in when it is built. Change them in .env and restart; no rebuild, and container images no longer need build arguments. The old names NEXT_PUBLIC_API_URL and NEXT_PUBLIC_COLLAB_URL still work.",
  ] },
  { version: "0.1.7", notes: [
    "Papers shared with you now show in All papers, next to your own and marked Shared; My papers lists only yours. Before, they were only under Shared with you, easy to miss on a phone.",
    "The Uncategorized view is titled Uncategorized, not All papers.",
  ] },
  { version: "0.1.6", notes: [
    "Sign in with Discord (optional): with DISCORD_GUILD_ID, members of that Discord server get an account on their first sign-in; without it, Discord opens the accounts already added with users.ts.",
    "Share a paper with a Discord member by name: the Share dialog lists everyone who has signed in with Discord, and @username works in the field too.",
    "A GitHub workflow builds the writ and rocs container images and pushes them to the GitHub Container Registry.",
  ] },
  { version: "0.1.5", notes: [
    "ADMIN_PASSWORD in .env sets the admin password on the first start, instead of a random one printed in the logs.",
    "Removing an account or changing its password now also closes its open editor tabs within seconds; before, they could keep editing until the session expired (30 days). users.ts remove refuses an unknown account instead of reporting it removed.",
    "users.ts passwd <account> changes only a password. Typing a password into users.ts under docker compose exec works (it failed with EAGAIN), add no longer resets an account's name when none is given, a typed password ends with Enter (no Ctrl-D), and a refused password prints one line instead of a stack trace. The README's Accounts section explains the first admin and every account command.",
  ] },
  { version: "0.1.4", notes: [
    "The container image builds from a fresh clone: the build no longer copies apps/web/public, an empty folder git does not keep.",
  ] },
  { version: "0.1.3", notes: [
    "docker compose and podman compose work from a plain checkout: styles come from npm (@rash-framework/styles), and rocs runs as its own service, built by compose from its git repository. No sibling repos needed. Docker builds no longer copy local node_modules, .env or databases into the image.",
  ] },
  { version: "0.1.2", notes: [
    "Pick any paper style from rash-framework/styles: RASH, arXiv, Cambridge, CEUR-WS and OUP.",
    "PDF export is printed on the server by rocs, in the paper's style, with an anonymized option for blind review. The in-browser print preview is gone.",
    "LaTeX export now comes from rocs, which replaces the compiler repo.",
    "The README says where to find the admin password the first start prints.",
    "docker compose builds the image: compose now names the Containerfile, which docker would not find on its own.",
    "pnpm 12.23 and dependencies updated to their latest releases.",
  ] },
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
