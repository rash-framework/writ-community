// One process, one port: Yjs collaboration over WebSocket + REST/MCP for agents.
import { createHash, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import * as Y from "yjs";
import { Server } from "@hocuspocus/server";
import { Database } from "@hocuspocus/extension-database";
import { parseHTML } from "linkedom";
import { setDOM, serializeRASH, displayName, outline, findSection, toHTML, ops, PAPER_ID } from "@writeditor/rash";
import { loadState, storeState, logChange, primeNotes, notifyNotes, forgetNotes, history, diffStates, saveVersion, versions, versionState, seedIfEmpty, migrateHeader, scrub, agentName, edit, read, listPapers, adoptOrphans, claimPaper, createPaper, hasPaper, canAccess, canWrite, requireWrite, requireComment, addComment, suggestEdit, decideSuggestion, resolveComment, notesOf, deletePaper, addMember, notes, markNotesSeen, members, removeMember, setMeta, ownerOf, store, MAX_PAPERS, HttpError, type Actor } from "./papers.ts";
import { newAgentKey, agentKeyOwner, newEditorKey, editorKeyOwner } from "./auth/keys.ts";
import { login, logout, seedAdmin, sessionOf } from "./auth/login.ts";
import { PROVIDERS, signIn, people, emailOf } from "./auth/identity.ts";
import { handleMcp } from "./mcp.ts";
import { loadExtensions, writ } from "./extensions.ts";
import { docxToRash, docxPreview } from "./import/docx.ts";
import { latexToRash, mainTex, unzip } from "./import/tex.ts";
import { TOOLS, toolContext, describeTools, latex, latexZip, pdf, styles } from "./tools.ts";
import { z } from "zod";

setDOM(parseHTML("<!doctype html><html><body></body></html>"));

const PORT = Number(process.env.SERVER_PORT ?? 8544); // ports and addresses come from the root .env (see .env.template)
const WEB_ORIGINS = (process.env.WEB_ORIGIN ?? `http://localhost:${process.env.WEB_PORT ?? 8543}`).split(",").map((o) => o.trim()); // comma separated: each address the web app is served from
// Optional shared agent token (legacy REST and /mcp/:paper routes): it reads and writes EVERY paper, so it must be long, and unset switches those routes off.
// People's own agent keys (/mcp) don't need it. Only `pnpm dev` (OPEN_ACCESS) falls back to a well-known token.
if (process.env.OPEN_ACCESS === "1" && process.env.NODE_ENV === "production") throw new Error("OPEN_ACCESS=1 lets anyone in under any name; refusing to start in production");
// Named agent tokens, "name:token,name2:token2": a token carries its agent's name (X-Actor is ignored), so a name cannot be spoofed.
// Each token reads and writes (as suggestions) EVERY paper, so it must be long; unset switches the legacy REST and /mcp/:paper routes off. Personal keys (/mcp) don't need it.
// Only `pnpm dev` (OPEN_ACCESS) falls back to a well-known token.
const AGENT_TOKENS = (process.env.AGENT_TOKENS ?? (process.env.OPEN_ACCESS === "1" ? "Agent:dev-agent-token" : "")).split(",").map((e) => e.trim()).filter(Boolean).map((e) => { const i = e.indexOf(":"); return { name: i < 0 ? "" : e.slice(0, i).trim().slice(0, 80), token: e.slice(i + 1) }; });
for (const a of AGENT_TOKENS) if (!a.name || (process.env.OPEN_ACCESS !== "1" && a.token.length < 32)) throw new Error("AGENT_TOKENS entries are name:token, and each token must be at least 32 characters (openssl rand -hex 32)");

// One sidebar chat turn for a server model (extensions.ts), as the browser sends it; the server adds the paper itself.
const CHAT_TURN = z.object({
  section: z.string().max(500_000).default(""), instruction: z.string().min(1).max(10_000),
  history: z.array(z.object({ role: z.enum(["user", "assistant"]), text: z.string().max(100_000) })).max(60).default([]),
});

const digest = (s: string) => createHash("sha256").update(s).digest();
const same = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));
// Only the `dev` script sets OPEN_ACCESS; it must never be set in production.
const OPEN = process.env.OPEN_ACCESS === "1";
type Who = { key: string; name: string };
/** The person behind a credential: a session token from /api/login, or in dev (OPEN) any name. `key` is what ownerOf() hashes into their member id. */
async function whoIs(cred: unknown): Promise<Who | null> {
  if (typeof cred !== "string" || !cred) return null; // dev accepts any name but still requires one: no name, no access
  if (OPEN) return { key: cred.slice(0, 80), name: cred.slice(0, 80) };
  const s = sessionOf(cred);
  return s ? { key: s.email, name: s.name } : null;
}
/** The person behind a request: their session (X-Writ-Session) or their editor key (Bearer wred_...). */
async function personOf(req: IncomingMessage): Promise<{ member: string; name: string } | null> {
  const bearer = (req.headers.authorization ?? "").replace(/^Bearer\s+/i, "");
  if (bearer.startsWith("wred_")) { const k = editorKeyOwner(bearer); return k ? { member: k.owner, name: k.name } : null; }
  const me = await whoIs(req.headers["x-writ-session"]);
  return me ? { member: ownerOf(me.key), name: me.name } : null;
}
/** A person to share a paper with, by the email of their account or, once they have signed in through another service, their handle there (in dev, by name). */
const findUser = (user: string) => {
  const a = user && !OPEN ? store.account(user.trim().toLowerCase()) ?? store.account(emailOf(user) ?? "") : undefined;
  return a ? { member: ownerOf(a.email), name: a.name } : user && OPEN ? { member: ownerOf(user), name: user } : null;
};
// shortcut: an agent token is a trusted-operator credential that can write to any paper, so roles do not bind it; per-paper scoping means personal agent keys (/mcp), which do check roles.
const agentFrom = (req: IncomingMessage): Actor | null => {
  const token = (req.headers.authorization ?? "").replace(/^Bearer\s+/i, "");
  const hit = token ? AGENT_TOKENS.find((a) => same(token, a.token)) : undefined;
  return hit ? { actor: hit.name, kind: "agent" } : null; // the name comes from the token, never from a header
};

/** An upload as RASH; with `preview`, also the original as {kind: "html" | "text", body} for the import dialog. */
async function convertUpload(from: "html" | "docx" | "latex", buf: Buffer, actor: string, preview = false) {
  try {
    if (from === "html") return { html: buf.toString("utf8"), source: preview ? { kind: "html", body: buf.toString("utf8") } : undefined };
    if (from === "docx") return { html: await docxToRash(buf, actor), source: preview ? { kind: "html", body: await docxPreview(buf) } : undefined };
    const files = unzip(buf);
    return { html: latexToRash(files, actor), source: preview ? { kind: "text", body: files.get(mainTex(files))!.toString("utf8") } : undefined };
  } catch (e) { throw e instanceof HttpError ? e : new HttpError(400, from === "docx" ? "That doesn't look like a .docx file" : "That doesn't look like a zipped LaTeX project"); }
}

async function readBuffer(req: IncomingMessage, limit = 5 * 1024 * 1024) {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, "Body too large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

const readBody = async (req: IncomingMessage, limit?: number) => (await readBuffer(req, limit)).toString("utf8");

const send = (res: ServerResponse, status: number, body: string | Uint8Array, type = "text/plain; charset=utf-8") => {
  res.writeHead(status, { "Content-Type": type, "X-Content-Type-Options": "nosniff" });
  res.end(body);
};

const PRESENCE = ["#e11d48", "#ea580c", "#ca8a04", "#16a34a", "#0891b2", "#2563eb", "#7c3aed", "#c026d3"];
const sanitizing = new Map<string, ReturnType<typeof setTimeout>>();
const server = new Server({
  port: PORT,
  extensions: [new Database({
    fetch: async ({ documentName }) => loadState(documentName),
    store: async ({ documentName, state }) => { storeState(documentName, state); },
  })],

  // Token = {"kind"?: "agent", "actor"?: agent name, "code": session token}; a human's name comes from their account.
  async onAuthenticate({ token, documentName, connectionConfig }): Promise<Actor & { code?: string }> {
    let claim: { actor?: unknown; kind?: unknown; code?: unknown } | null = null;
    try { claim = JSON.parse(token); } catch { /* rejected below */ }
    const me = claim && typeof claim === "object" ? await whoIs(claim.code) : null;
    if (!me) throw Object.assign(new Error("Sign in first"), { reason: "Sign in first" }); // reason: what the client is told (Hocuspocus sends error.reason)
    // Papers are made with POST /api/papers: an unknown id is never claimed, and "not yours" looks the same as "doesn't exist".
    if (!hasPaper(documentName) || !canAccess(documentName, ownerOf(me.key))) throw Object.assign(new Error("No such paper"), { reason: "No such paper" });
    // Humans are who their account says; only agents name themselves (they act on a person's behalf).
    const agent = claim!.kind === "agent";
    connectionConfig.readOnly = !canWrite(documentName, ownerOf(me.key)); // viewers and commenters can read and follow live, not edit
    return { actor: (agent ? agentName(claim!.actor, displayName(me.name)) : displayName(me.name)).slice(0, 80) || "Anonymous", kind: agent ? "agent" : "human", id: ownerOf(me.key), code: OPEN ? undefined : String(claim!.code) }; // code: re-checked while the socket is open
  },

  // An open socket was only checked when it connected: re-check its session, so an expired, signed-out or removed account
  // (users.ts remove/passwd run in another process and only change the database) can't keep editing.
  async connected({ connection, context }) {
    if (!context?.code) return;
    const t = setInterval(() => {
      if (sessionOf(context.code)) return;
      console.log(`[session] ended, closing ${context.actor}`); connection.close({ code: 4401, reason: "Session ended: sign in again" });
    }, 10_000);
    connection.onClose(() => clearInterval(t));
  },

  // Presence is shown to everyone: pin each client's `user` to its authenticated actor and a palette colour, so a socket cannot inject a name, markup or CSS into other people's cursors.
  async beforeHandleAwareness({ states, context }) {
    if (!context?.actor) return;
    const color = PRESENCE[[...context.actor].reduce((h, c) => (h * 31 + c.codePointAt(0)!) >>> 0, 7) % PRESENCE.length];
    for (const st of states.values()) if (st) st.user = { name: context.actor, color };
  },

  async afterLoadDocument({ documentName, document, context }) {
    const creator: Actor | null = context?.kind === "human" ? context : null; // whoever's open created the paper
    let fresh = false;
    try { document.transact(() => { fresh = seedIfEmpty(document, creator?.actor); migrateHeader(document); }, "seed"); scrub(document); } // scrub: papers stored before sanitizing existed are cleaned on load
    catch (e) { console.error(`seed/migrate failed for ${documentName}:`, e); } // a malformed paper must still load
    if (fresh && creator) logChange(documentName, creator, Y.encodeStateAsUpdate(document)); // the creator is its first author
    primeNotes(documentName, document); // comments already there notify nobody

  },

  async afterUnloadDocument({ documentName }) { forgetNotes(documentName); },

  async onChange({ documentName, update, context, document }) {
    const who: Actor = context?.actor ? context : { actor: "System", kind: "system" };
    logChange(documentName, who, update);
    if (context?.actor) notifyNotes(documentName, document, who);
    document.broadcastStateless(JSON.stringify({ type: "change", actor: who.actor, kind: who.kind, at: Date.now() }));
    // A hostile client can write the Y.Doc directly; look at what arrived shortly after, not on every keystroke.
    if (context?.actor && !sanitizing.has(documentName)) sanitizing.set(documentName, setTimeout(() => { sanitizing.delete(documentName); scrub(document); }, 1000));
  },

  async onRequest({ request: req, response: res, instance: hp }) {
    const url = new URL(req.url ?? "/", "http://x");
    const origin = String(req.headers.origin ?? "");
    res.setHeader("Access-Control-Allow-Origin", WEB_ORIGINS.includes(origin) ? origin : WEB_ORIGINS[0]);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Actor, X-Writ-Session, Mcp-Session-Id, Mcp-Protocol-Version");
    res.setHeader("Access-Control-Expose-Headers", "X-Rocs-Pdf"); // whether a LaTeX zip holds its compiled PDF
    res.setHeader("Access-Control-Allow-Methods", "GET, PUT, POST, PATCH, DELETE, OPTIONS");
    if (req.method === "OPTIONS") { res.writeHead(204).end(); throw null; }

    if ((url.pathname === "/api/login" || url.pathname === "/api/logout") && req.method === "POST") { // built-in accounts (src/users.ts); called by the web app's /login and /logout
      try {
        if (url.pathname === "/api/logout") { logout(String(req.headers["x-writ-session"] ?? "")); send(res, 200, "ok"); throw null; }
        const { email, password } = JSON.parse(await readBody(req, 2048) || "{}");
        if (OPEN) { const name = String(email ?? "").trim().slice(0, 80); if (!name) throw new HttpError(401, "Sign in first"); send(res, 200, JSON.stringify({ token: name, name, expires_in: 90 * 86400 }), "application/json"); throw null; } // dev: any name, no password
        send(res, 200, JSON.stringify(login(String(email ?? ""), String(password ?? ""))), "application/json");
      } catch (e) { if (e === null) throw null; send(res, e instanceof HttpError ? e.status : 400, e instanceof HttpError ? e.message : "Bad request"); }
      throw null;
    }

    // Sign in through another service (auth/identity.ts), for the web app's /login/<provider>. GET /api/login: the services on offer;
    // GET /api/login/<provider>: where to send the browser; POST: the code it brings back. None in dev (OPEN): there a session is just a name.
    if (url.pathname === "/api/login" && req.method === "GET") {
      send(res, 200, JSON.stringify(OPEN ? [] : [...PROVIDERS].map(([id, p]) => ({ id, label: p.label }))), "application/json");
      throw null;
    }
    const lp = OPEN ? null : url.pathname.match(/^\/api\/login\/([a-z]+)$/);
    if (lp) {
      try {
        const provider = PROVIDERS.get(lp[1]);
        if (!provider) throw new HttpError(404, "No such sign-in");
        const redirect = `${WEB_ORIGINS[0]}/login/${lp![1]}`;
        if (req.method === "GET") send(res, 200, provider.authorizeUrl(redirect, url.searchParams.get("state") ?? ""));
        else if (req.method === "POST") send(res, 200, JSON.stringify(await signIn(lp![1], redirect, String(JSON.parse(await readBody(req, 2048) || "{}").code ?? ""))), "application/json");
        else throw new HttpError(405, "Method not allowed");
      } catch (e) { send(res, e instanceof HttpError ? e.status : 400, e instanceof HttpError ? e.message : "Bad request"); }
      throw null;
    }

    if (url.pathname === "/api/people" && req.method === "GET") { // who the Share dialog offers: people who signed in through another service, without their emails
      try {
        const me = await whoIs(req.headers["x-writ-session"]);
        if (!me) throw new HttpError(401, "Sign in first");
        send(res, 200, JSON.stringify(people(me.key)), "application/json");
      } catch (e) { send(res, e instanceof HttpError ? e.status : 400, e instanceof HttpError ? e.message : "Bad request"); }
      throw null;
    }

    const pk = url.pathname.match(new RegExp(`^/api/papers/(${PAPER_ID})/key$`));
    if (pk && req.method === "POST") { // an agent key for this one paper, shown once; the agent gets the role of the person who made it
      try {
        const me = await whoIs(req.headers["x-writ-session"]);
        if (!me) throw new HttpError(401, "Sign in first");
        if (!canAccess(pk[1], ownerOf(me.key))) throw new HttpError(404, "No such paper");
        send(res, 200, newAgentKey(pk[1], ownerOf(me.key), displayName(me.name || "Anonymous")));
      } catch (e) { send(res, e instanceof HttpError ? e.status : 400, e instanceof HttpError ? e.message : "Bad request"); }
      throw null;
    }

    // What extensions add (extensions.ts): the server's chat models, and routes on a paper. Writ checks the sign-in, access to the paper
    // and the input size, gives the paper as stored (never the browser's copy), and leaves the rest to the extension.
    if (url.pathname === "/api/models" && req.method === "GET") { // the server's chat models this person is offered; none without a sign-in
      const me = await whoIs(req.headers["x-writ-session"]), who = me && { member: ownerOf(me.key), name: me.name, email: me.key };
      send(res, 200, JSON.stringify(who ? [...writ.models].filter(([, m]) => m.offered?.(who) ?? true).map(([id, m]) => ({ id, label: m.label })) : []), "application/json");
      throw null;
    }
    const ext = url.pathname.match(new RegExp(`^/api/papers/(${PAPER_ID})/(x|models)/([a-z][a-z0-9-]{0,31})$`));
    if (ext && req.method === "POST") {
      try {
        const me = await whoIs(req.headers["x-writ-session"]);
        if (!me) throw new HttpError(401, "Sign in first");
        const [, paper, kind, name] = ext, who = { member: ownerOf(me.key), name: me.name, email: me.key };
        if (!canAccess(paper, who.member)) throw new HttpError(404, "No such paper");
        const route = kind === "x" ? writ.routes.get(name) : undefined, offered = kind === "models" ? writ.models.get(name) : undefined;
        const model = offered && (offered.offered?.(who) ?? true) ? offered : undefined;
        if (!route && !model) throw new HttpError(404, "Not available on this server");
        const body: unknown = JSON.parse(await readBody(req, 1 << 20) || "{}");
        const html = async () => {
          const conn = await hp.openDirectConnection(paper, { actor: "reader", kind: "system" });
          try { return serializeRASH(read(conn.document!), notesOf(conn.document!) as any); } finally { await conn.disconnect(); }
        };
        const out = route ? await route({ who, paper, html, body }) : await model!.ask(who, { ...CHAT_TURN.parse(body), paper: await html() });
        send(res, 200, JSON.stringify(out ?? null), "application/json");
      } catch (e) {
        const bad = e instanceof SyntaxError || e instanceof z.ZodError; // the request's fault; anything else is the extension's
        if (!(e instanceof HttpError) && !bad) console.error(e);
        send(res, e instanceof HttpError ? e.status : bad ? 400 : 500, e instanceof HttpError ? e.message : bad ? "Bad request" : "Server error");
      }
      throw null;
    }

    if (url.pathname === "/api/editor-key" && req.method === "POST") { // a person's editor key (VS Code), shown once
      try {
        const me = await whoIs(req.headers["x-writ-session"]);
        if (!me) throw new HttpError(401, "Sign in first");
        send(res, 200, newEditorKey(ownerOf(me.key), displayName(me.name || "Anonymous")));
      } catch (e) { send(res, e instanceof HttpError ? e.status : 400, e instanceof HttpError ? e.message : "Bad request"); }
      throw null;
    }

    if (url.pathname === "/api/ops" && req.method === "GET") { // what can be done to a paper, with JSON Schemas
      send(res, 200, JSON.stringify(describeTools()), "application/json");
      throw null;
    }

    if (url.pathname === "/api/styles" && req.method === "GET") { // the export styles, from rocs: which compile to a PDF
      try { send(res, 200, JSON.stringify(await styles()), "application/json"); }
      catch (e) { send(res, e instanceof HttpError ? e.status : 502, e instanceof HttpError ? e.message : "Bad gateway"); }
      throw null;
    }

    const runOp = url.pathname.match(new RegExp(`^/api/papers/(${PAPER_ID})/ops/(\\w+)$`));
    if (runOp && req.method === "POST") { // one endpoint for every operation, with the same checks as MCP
      try {
        const who = agentFrom(req);
        if (!who) throw new HttpError(401, "Missing or invalid agent token");
        if (!hasPaper(runOp[1])) throw new HttpError(404, "No such paper");
        const tool = TOOLS.find((t) => t.name === runOp[2]);
        if (!tool) throw new HttpError(404, `No such operation "${runOp[2]}"`);
        const args = z.object(tool.input).safeParse(JSON.parse((await readBody(req)) || "{}"));
        if (!args.success) throw new HttpError(400, `Invalid arguments: ${args.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
        send(res, 200, await tool.run(toolContext(hp, runOp[1], who), args.data));
      } catch (e) { send(res, e instanceof HttpError ? e.status : 400, e instanceof HttpError ? e.message : "Bad request"); }
      throw null;
    }

    if (url.pathname === "/api/import-preview" && req.method === "POST") { // what an upload would become, without creating anything: the RASH, and the original to compare it with
      try {
        const me = await whoIs(req.headers["x-writ-session"]);
        if (!me) throw new HttpError(401, "Sign in first");
        const from = url.searchParams.get("from");
        if (from !== "html" && from !== "docx" && from !== "latex") throw new HttpError(400, "Unknown import type");
        send(res, 200, JSON.stringify(await convertUpload(from, await readBuffer(req, 15 * 1024 * 1024), displayName(me.name || "Anonymous"), true)), "application/json");
      } catch (e) { send(res, e instanceof HttpError ? e.status : 400, e instanceof HttpError ? e.message : "Bad request"); }
      throw null;
    }

    if (url.pathname === "/api/papers" && req.method === "POST") { // new paper: blank, or ?from=docx|html|latex with the file as the body (latex: a .zip of the project)
      try {
        const me = await whoIs(req.headers["x-writ-session"]);
        if (!me) throw new HttpError(401, "Sign in first");
        const who: Actor = { actor: displayName(me.name || "Anonymous"), kind: "human" };
        const from = url.searchParams.get("from");
        const html = from === "html" || from === "docx" || from === "latex" ? (await convertUpload(from, await readBuffer(req, 15 * 1024 * 1024), who.actor)).html : undefined;
        send(res, 200, createPaper(ownerOf(me.key), who, html));
      } catch (e) { send(res, e instanceof HttpError ? e.status : 400, e instanceof HttpError ? e.message : "Bad request"); }
      throw null;
    }

    // People's comments and suggestions: commenters' sockets are read-only, so the server applies them (as that person) through the same attributed edit path.
    const cm = url.pathname.match(new RegExp(`^/api/papers/(${PAPER_ID})/(comments|suggestions)(?:/([\\w-]{1,64})/(accept|reject|resolve))?$`));
    if (cm && req.method === "POST" && (!cm[4] || (cm[2] === "suggestions" ? cm[4] !== "resolve" : cm[4] === "resolve"))) {
      try {
        const me = await whoIs(req.headers["x-writ-session"]);
        if (!me) throw new HttpError(401, "Sign in first");
        const owner = ownerOf(me.key);
        if (!canAccess(cm[1], owner)) throw new HttpError(404, "No such paper");
        const who: Actor = { actor: displayName(me.name || "Anonymous"), kind: "human", id: owner }, b = JSON.parse(await readBody(req, 64 * 1024) || "{}");
        let out = "ok";
        if (cm[4]) {
          requireWrite(cm[1], owner);
          if (cm[4] === "resolve") await resolveComment(hp, cm[1], who, cm[3], b.status === "open" ? "open" : "resolved");
          else await decideSuggestion(hp, cm[1], who, cm[3], cm[4] === "accept");
        } else {
          requireComment(cm[1], owner);
          out = JSON.stringify({ id: cm[2] === "comments" ? await addComment(hp, cm[1], who, b) : await suggestEdit(hp, cm[1], who, b) });
        }
        send(res, 200, out, "application/json");
      } catch (e) { send(res, e instanceof HttpError ? e.status : 400, e instanceof HttpError ? e.message : "Bad request"); }
      throw null;
    }

    const src = url.pathname.match(new RegExp(`^/api/papers/(${PAPER_ID})/source$`));
    if (src && req.method === "PUT") { // the whole paper as RASH HTML, written by a person (editor in VS Code): attributed to them, applied directly, only the changed nodes rewritten
      try {
        const me = await personOf(req);
        if (!me) throw new HttpError(401, "Sign in first");
        if (!canAccess(src[1], me.member)) throw new HttpError(404, "No such paper");
        requireWrite(src[1], me.member);
        await edit(hp, src[1], { actor: displayName(me.name || "Anonymous"), kind: "human", id: me.member }, ops.setPaper(await readBody(req))); // edit() sanitizes like every other write
        send(res, 200, "ok");
      } catch (e) { send(res, e instanceof HttpError ? e.status : 400, e instanceof HttpError ? e.message : "Bad request"); }
      throw null;
    }

    const dm = url.pathname.match(new RegExp(`^/api/papers/(${PAPER_ID})/diff$`));
    if (dm && req.method === "GET") { // what a run of changes did: the paper before its first change and after its last
      try {
        const me = await whoIs(req.headers["x-writ-session"]);
        if (!me) throw new HttpError(401, "Sign in first");
        if (!canAccess(dm[1], ownerOf(me.key))) throw new HttpError(404, "No such paper");
        const from = Number(url.searchParams.get("from")), to = Number(url.searchParams.get("to"));
        if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from) throw new HttpError(400, "from and to must be change ids");
        send(res, 200, JSON.stringify(diffStates(dm[1], from, to)), "application/json");
      } catch (e) { send(res, e instanceof HttpError ? e.status : 400, e instanceof HttpError ? e.message : "Bad request"); }
      throw null;
    }

    const ver = url.pathname.match(new RegExp(`^/api/papers/(${PAPER_ID})/versions(?:/(\\d{1,9}))?$`));
    if (ver && (ver[2] ? req.method === "GET" : req.method === "GET" || req.method === "POST")) { // named versions: people with access save, list and fetch
      try {
        const me = await whoIs(req.headers["x-writ-session"]);
        if (!me) throw new HttpError(401, "Sign in first");
        if (!canAccess(ver[1], ownerOf(me.key))) throw new HttpError(404, "No such paper");
        if (req.method === "POST") requireWrite(ver[1], ownerOf(me.key));
        if (ver[2]) {
          const state = versionState(ver[1], Number(ver[2]));
          if (!state) throw new HttpError(404, "No such version");
          send(res, 200, state, "application/octet-stream");
        } else if (req.method === "GET") send(res, 200, JSON.stringify(versions(ver[1])), "application/json");
        else {
          const body = JSON.parse(await readBody(req, 4096) || "{}");
          await saveVersion(hp, ver[1], { actor: displayName(me.name || "Anonymous"), kind: "human" }, String(body.label ?? ""), String(body.notes ?? ""), ownerOf(me.key));
          send(res, 201, "ok");
        }
      } catch (e) { send(res, e instanceof HttpError ? e.status : 400, e instanceof HttpError ? e.message : "Bad request"); }
      throw null;
    }

    if (url.pathname === "/api/notifications" && (req.method === "GET" || req.method === "POST")) { // your inbox; POST marks it all read
      try {
        const me = await whoIs(req.headers["x-writ-session"]);
        if (!me) throw new HttpError(401, "Sign in first");
        if (req.method === "POST") { markNotesSeen(ownerOf(me.key)); send(res, 200, "ok"); } else send(res, 200, JSON.stringify(notes(ownerOf(me.key))), "application/json");
      } catch (e) { send(res, e instanceof HttpError ? e.status : 400, e instanceof HttpError ? e.message : "Bad request"); }
      throw null;
    }

    const mine = url.pathname.match(new RegExp(`^/api/papers(?:/(${PAPER_ID})(/members(?:/(\\w{1,32}))?)?)?$`));
    if (mine && (!mine[1] ? req.method === "GET" : mine[3] ? req.method === "DELETE" : mine[2] ? req.method === "GET" || req.method === "POST" : req.method === "PATCH" || req.method === "DELETE")) {
      try {
        const me = await whoIs(req.headers["x-writ-session"]);
        if (!me) throw new HttpError(401, "Sign in first");
        const owner = ownerOf(me.key);
        if (!mine![1]) {
          if (OPEN) adoptOrphans(owner); // local dev: your pre-ownership papers are yours
          send(res, 200, JSON.stringify({ name: me.name, max: MAX_PAPERS, papers: listPapers(owner) }), "application/json");
        } else if (mine![3]) {
          removeMember(mine![1], owner, mine![3]);
          hp.closeConnections(mine![1]); // they're refused on reconnect; everyone else just reconnects
          send(res, 200, "ok");
        } else if (mine![2]) {
          if (req.method === "GET") send(res, 200, JSON.stringify(members(mine![1], owner)), "application/json");
          else {
            const parsed = JSON.parse(await readBody(req, 1024) || "{}");
            const user = String(parsed.user ?? "").trim();
            const who = findUser(user);
            if (!who) throw new HttpError(404, `No user called "${user.slice(0, 40)}"${PROVIDERS.size ? ` (people from ${[...PROVIDERS.values()].map((p) => p.label).join(", ")} can be added once they have signed in to Writ)` : ""}`);
            addMember(mine![1], owner, who.member, who.name, parsed.role, displayName(me.name));
            hp.closeConnections(mine![1]); // a demoted member's open socket was authorised as an editor: they reconnect with the new role
            send(res, 200, "ok");
          }
        } else if (req.method === "DELETE") {
          deletePaper(mine![1], owner);
          hp.closeConnections(mine![1]); // kick anyone still editing it
          send(res, 200, "ok");
        } else { setMeta(mine![1], owner, JSON.parse(await readBody(req, 4096) || "{}")); send(res, 200, "ok"); }
      } catch (e) {
        send(res, e instanceof HttpError ? e.status : 400, e instanceof HttpError ? e.message : "Bad request");
      }
      throw null;
    }

    const m = url.pathname.match(new RegExp(`^/(api/papers|mcp)/(${PAPER_ID})(?:/(outline|history|latex|pdf|sections))?(?:/([^/]+))?$`));
    if (!m) return; // fall through to Hocuspocus' default response
    const [, area, paper, sub, key] = m;
    try {
      const pkey = area === "mcp" ? agentKeyOwner((req.headers.authorization ?? "").replace(/^Bearer\s+/i, "")) : undefined;
      if (pkey && pkey.paper === paper && hasPaper(paper)) { // this paper's own key: that person's role, as an agent
        const raw = req.method === "POST" ? await readBody(req) : "";
        await handleMcp(hp, { paper, owner: pkey.owner }, { actor: `${String(req.headers["x-actor"] ?? "Claude").slice(0, 50)} (via ${displayName(pkey.name)})`, kind: "agent", id: pkey.owner }, req, res, raw ? JSON.parse(raw) : undefined);
        throw null;
      }
      const writer = req.method === "GET" ? null : agentFrom(req);
      if (req.method !== "GET" && !writer) throw new HttpError(401, "Missing or invalid agent token");
      if (area === "mcp" && !agentFrom(req)) throw new HttpError(401, "Missing or invalid agent token"); // GET /mcp must not reveal which papers exist
      // Papers are made by opening them in the editor; REST/MCP must not conjure new ones (they'd dodge the paper cap).
      if (!hasPaper(paper)) throw new HttpError(404, "No such paper");

      if (area === "mcp") {
        const raw = req.method === "POST" ? await readBody(req) : "";
        await handleMcp(hp, { paper }, writer!, req, res, raw ? JSON.parse(raw) : undefined);
        throw null;
      }

      // Reads: the shared agent token (shortcut: any paper, until scoped keys) or a signed-in person who owns or was shared the paper.
      let reader: { member: string; name: string } | null = null; // a person; the agent token reads everything
      if (req.method === "GET" && !agentFrom(req)) {
        reader = await personOf(req);
        if (!reader) throw new HttpError(401, "Sign in first");
        if (!canAccess(paper, reader.member)) throw new HttpError(404, "No such paper");
      }
      if (req.method === "GET" && sub === "history") {
        const email = reader ? (await whoIs(req.headers["x-writ-session"]))?.key ?? "" : ""; // an editor key has no session: no email
        const rows = reader ? writ.historyFilters.reduce((r, f) => f({ ...reader!, email }, r), history(paper)) : history(paper);
        send(res, 200, JSON.stringify(rows), "application/json");
      } else if (req.method === "GET") {
        const conn = await hp.openDirectConnection(paper, { actor: "reader", kind: "system" });
        const doc = read(conn.document!), notes = notesOf(conn.document!);
        await conn.disconnect();
        if (!sub) send(res, 200, serializeRASH(doc, notes as any), "text/html; charset=utf-8");
        else if (sub === "outline") send(res, 200, JSON.stringify(outline(doc)), "application/json");
        else if (sub === "latex" || sub === "pdf") {
          const out = { style: url.searchParams.get("style") ?? undefined, anon: url.searchParams.get("anon") === "1" };
          if (sub === "pdf") send(res, 200, await pdf(doc, out), "application/pdf");
          else if (url.searchParams.get("zip") !== "1") send(res, 200, await latex(doc, out), "application/x-tex");
          else { const { zip, pdf: built } = await latexZip(doc, out); res.setHeader("X-Rocs-Pdf", built ? "1" : "0"); send(res, 200, zip, "application/zip"); }
        }
        else if (sub === "sections" && key) {
          const hit = findSection(doc, decodeURIComponent(key));
          if (!hit) throw new HttpError(404, "No such section");
          send(res, 200, toHTML(hit.node), "text/html; charset=utf-8");
        } else throw new HttpError(404, "Not found");
      } else throw new HttpError(405, "Method not allowed");
    } catch (e) {
      if (e === null) throw null;
      if (!res.headersSent) send(res, e instanceof HttpError ? e.status : 500, e instanceof HttpError ? e.message : "Server error");
      if (!(e instanceof HttpError)) console.error(e);
    }
    throw null; // tell Hocuspocus the request was handled
  },
});

await loadExtensions();
const preset = process.env.ADMIN_PASSWORD;
let adminPassword: string | undefined;
try { adminPassword = OPEN ? undefined : seedAdmin(preset); } catch (e) { console.error(`ADMIN_PASSWORD: ${(e as Error).message}`); process.exit(1); }
if (adminPassword) console.warn(preset ? `No accounts yet: created "admin" with the password in ADMIN_PASSWORD.`
  : `No accounts yet: created "admin" with password ${adminPassword} (shown only now). Change it with users.ts passwd admin: see README, Accounts (with compose: docker compose exec writ node apps/server/src/auth/users.ts passwd admin)`);
await server.listen();
console.log(`writeditor server on :${PORT}  (ws + /api/papers/:id + /mcp/:id)`);
