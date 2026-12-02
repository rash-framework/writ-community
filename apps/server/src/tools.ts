// The one list of things an agent or script can do to a paper. REST (/api/papers/:id/ops/:name) and MCP are both generated
// from it, so a new capability is one entry here and shows up on every surface with the same input checks.
import type { ZodRawShape } from "zod";
import { z } from "zod";
import { parseHTML } from "linkedom";
import type { Node as PMNode } from "prosemirror-model";
import type { Hocuspocus } from "@hocuspocus/server";
import { serializeRASH, outline, findSection, toHTML, suggestions, threads, anonymize } from "@writeditor/rash";
import { edit, read, history, notesOf, addComment, suggestInSection, decideSuggestion, resolveComment, type Actor } from "./papers.ts";
import { HttpError } from "./errors.ts";

/** rocs, the compiler service (LaTeX and PDF), at ROCS_URL; see .env.template. */
const ROCS_URL = process.env.ROCS_URL ?? "http://localhost:8545";
/** POST a RASH paper to rocs; its 400 (an unknown template or style) stays a 400 here, anything else is a 502. */
async function rocs(path: string, rash: string): Promise<Response> {
  const r = await fetch(`${ROCS_URL}${path}`, { method: "POST", body: rash, headers: { "Content-Type": "text/html; charset=utf-8" } })
    .catch(() => { throw new HttpError(502, "The compiler (rocs) is not reachable"); });
  if (r.ok || r.status === 400) return r;
  throw new HttpError(502, `The compiler (rocs) failed: ${r.status}`);
}
/** A style id from a request: a bare name, so it cannot add query parameters to the compiler's URL. */
const styleArg = (s: string) => { if (!/^[a-z][a-z0-9-]{0,31}$/.test(s)) throw new HttpError(400, "Unknown style"); return s; };
/** The LaTeX styles rocs has, each with whether it compiles to a PDF there ({ id, name, pdf, missing }). Where an install's or an account's
 *  own set of styles will narrow the list. */
export async function styles(): Promise<unknown> {
  const r = await fetch(`${ROCS_URL}/styles`).catch(() => { throw new HttpError(502, "The compiler (rocs) is not reachable"); });
  if (!r.ok) throw new HttpError(502, `The compiler (rocs) failed: ${r.status}`);
  return r.json();
}
const failed = async (r: Response) => new HttpError(400, await r.text());

/** Export options: a style other than the paper's own; `anon` drops who wrote it (authors, affiliations, acknowledgements) for blind review. */
type Out = { style?: string; anon?: boolean };
/** The paper's RASH as the compiler gets it. */
function forRocs(doc: PMNode, anon = false, inlineOnly = false) {
  const page = parseHTML(serializeRASH(doc)).document;
  if (inlineOnly) page.querySelectorAll("img").forEach((i) => { if (!/^data:/i.test(i.getAttribute("src") ?? "")) i.removeAttribute("src"); }); // a relative path would read the compiler's own files
  if (anon) anonymize(page);
  return page.toString();
}

/** LaTeX for a paper, in `style` or its own (writ:style, else RASH); a style the compiler lacks is a 400, not a crash. */
export async function latex(doc: PMNode, { style, anon }: Out = {}): Promise<string> {
  const r = await rocs(`/latex${style ? `?template=${styleArg(style)}` : ""}`, forRocs(doc, anon));
  if (!r.ok) throw await failed(r);
  return r.text();
}
/** The LaTeX source as a zip (main.tex, class files, figures) with main.pdf compiled from it by rocs; `pdf` is false when it would not compile. */
export async function latexZip(doc: PMNode, { style, anon }: Out = {}): Promise<{ zip: Uint8Array; pdf: boolean }> {
  const r = await rocs(`/latex.zip${style ? `?template=${styleArg(style)}` : ""}`, forRocs(doc, anon, true));
  if (!r.ok) throw await failed(r);
  return { zip: new Uint8Array(await r.arrayBuffer()), pdf: r.headers.get("X-Rocs-Pdf") === "1" };
}
/** The paper as a PDF in `style` or its own (its own, when not offered, prints as RASH), printed by rocs from the style's CSS. */
export async function pdf(doc: PMNode, { style, anon }: Out = {}): Promise<Uint8Array> {
  const rash = forRocs(doc, anon, true);
  let r = await rocs(`/pdf${style ? `?style=${styleArg(style)}` : ""}`, rash);
  if (r.status === 400 && !style) r = await rocs("/pdf?style=rash", rash); // an explicitly asked style that fails is the caller's error
  if (!r.ok) throw await failed(r);
  return new Uint8Array(await r.arrayBuffer());
}

/** What a tool may do: read the current paper, or change it (as the caller, through the attribution and RASH checks). */
export type Ctx = { paper: string; hp: Hocuspocus; who: Actor; doc(): Promise<PMNode>; notes(): Promise<Record<string, unknown>>; apply(change: (doc: PMNode) => PMNode): Promise<{ direct: boolean }> };
export type Tool = { name: string; description: string; input: ZodRawShape; run(c: Ctx, a: any): Promise<string> };

export const toolContext = (hp: Hocuspocus, paper: string, who: Actor): Ctx => ({
  paper, hp, who,
  async doc() {
    const conn = await hp.openDirectConnection(paper, who);
    try { return read(conn.document!); } finally { await conn.disconnect(); }
  },
  async notes() {
    const conn = await hp.openDirectConnection(paper, who);
    try { return notesOf(conn.document!); } finally { await conn.disconnect(); }
  },
  apply: (change) => edit(hp, paper, who, change),
});


export const TOOLS: Tool[] = [
  { name: "get_paper", description: "The whole paper as RASH HTML (semantic HTML: <section> + <h1>, <figure>, role=doc-* ...).", input: {},
    run: async (c) => serializeRASH(await c.doc(), await c.notes() as any) },
  { name: "get_outline", description: "Sections and figures with their ids, depth and headings. Cheap; call this first.", input: {},
    run: async (c) => JSON.stringify(outline(await c.doc()).map(({ pos, ...o }) => o), null, 2) },
  { name: "get_section", description: "One section's HTML, by id or exact heading text.", input: { key: z.string() },
    run: async (c, { key }) => {
      const hit = findSection(await c.doc(), key);
      if (!hit) throw new HttpError(404, `No section "${key}"`);
      return toHTML(hit.node);
    } },
  { name: "edit_text", description: "Suggest a text change: replace one exact piece of text inside a section (by id or heading) with another, optionally with a comment saying why. `find` must occur exactly once in that section (add surrounding words if not). It is stored as a suggestion (tracked change) that a person accepts or rejects; the original text stays until then. You cannot change figures, tables, code or the header, and you cannot write to the paper directly: for anything else, use add_comment to tell a person what to change.",
    input: { key: z.string(), find: z.string().max(10_000), replace: z.string().max(50_000), comment: z.string().max(5_000).optional() },
    run: async (c, a) => `Suggestion ${await suggestInSection(c.hp, c.paper, c.who, a)} added for a person to accept or reject.` },
  { name: "list_suggestions", description: "Pending suggestions (tracked changes): id, by, agent, del (text to remove), ins (text to add). Reply to one with reply_comment using its id.", input: {},
    run: async (c) => JSON.stringify(suggestions(await c.doc()).map((s) => ({ id: s.id, by: s.by, agent: !!(s as any).agent, del: s.del, ins: s.ins })), null, 2) },
  { name: "list_comments", description: "Comment threads (root comments with their replies and status).", input: {},
    run: async (c) => JSON.stringify(threads(await c.notes() as any), null, 2) },
  { name: "add_comment", description: "Comment on an exact quote (must occur once) or on a section heading (id or heading text). Comments never change the paper.",
    input: { quote: z.string().optional(), section: z.string().optional(), text: z.string() },
    run: async (c, a) => `Comment ${await addComment(c.hp, c.paper, c.who, a)} added.` },
  { name: "reply_comment", description: "Reply to a comment or a suggestion by its id (c-... or s-...).", input: { id: z.string(), text: z.string() },
    run: async (c, { id, text }) => `Reply ${await addComment(c.hp, c.paper, c.who, { parent: id, text })} added.` },
  { name: "resolve_comment", description: "Resolve (or reopen) a comment thread. People only: agents are refused.", input: { id: z.string(), status: z.enum(["resolved", "open"]).optional() },
    run: async (c, { id, status }) => { await resolveComment(c.hp, c.paper, c.who, id, status); return `Comment ${id} ${status ?? "resolved"}.`; } },
  { name: "accept_suggestion", description: "Accept a suggestion by id. People only: agents are refused (they suggest, a person decides).", input: { id: z.string() },
    run: async (c, { id }) => { await decideSuggestion(c.hp, c.paper, c.who, id, true); return `Accepted ${id}.`; } },
  { name: "reject_suggestion", description: "Reject a suggestion by id. People only: agents are refused.", input: { id: z.string() },
    run: async (c, { id }) => { await decideSuggestion(c.hp, c.paper, c.who, id, false); return `Rejected ${id}.`; } },
  { name: "export_latex", description: "The paper converted to LaTeX, in the paper's own style.", input: {},
    run: async (c) => latex(await c.doc()) },
  { name: "get_history", description: "Who changed the paper recently (people and agents).", input: {},
    run: async (c) => JSON.stringify(history(c.paper, 30), null, 2) },
];

/** Name, description and JSON Schema of every tool: what a client or an OpenAPI generator needs. */
export const describeTools = () => TOOLS.map((t) => ({ name: t.name, description: t.description, input: z.toJSONSchema(z.object(t.input)) }));
