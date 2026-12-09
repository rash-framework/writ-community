// Papers live as Yjs documents (the collaboration truth); RASH HTML is a lossless view of them.
// The rules (who owns what, the cap, tombstones) live here; where bytes are kept is `store` (store.ts).
import { readFileSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import * as Y from "yjs";
import type { Node as PMNode } from "prosemirror-model";
import { prosemirrorToYXmlFragment, yXmlFragmentToProseMirrorRootNode, updateYFragment } from "y-prosemirror";
import type { Hocuspocus } from "@hocuspocus/server";
import { Transform } from "prosemirror-transform";
import { ops, schema, rashProblems, parseRASH, parseRASHWithSuggestions, FIELD, rashShell, findSection, sanitizeDoc, asSuggestions, stripForeignMarkup, suggestibleView, original, suggestions, acceptSuggestion, rejectSuggestion } from "@writeditor/rash";
import { HttpError } from "./errors.ts";
import { sqliteStore } from "./store.ts";

export { HttpError, FIELD };
export type Actor = { actor: string; kind: "human" | "agent" | "system"; id?: string }; // actor: display name only (not unique); id: the person's unique member id

export const store = sqliteStore(process.env.DB_PATH ?? "writeditor.sqlite");

const sample = readFileSync(new URL(import.meta.resolve("@writeditor/rash/sample.html")), "utf8");

export const loadState = (name: string) => store.loadState(name);
// Deleted papers: a still-open editor session must not write its copy back or re-create the paper, even after a restart.
const deleted = new Set(store.deletedIds());
export const storeState = (name: string, state: Uint8Array) => deleted.has(name) ? undefined : store.saveState(name, state, Date.now());

/** The name an agent connection is logged under: what it called itself (control characters out), always ending "(via <person>)" so it cannot pass as another person's agent. */
export const agentName = (claimed: unknown, person: string) => `${String(claimed || "Agent").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s*\((?:[^)]*\s)?via\s[^)]*\)/gi, "").trim().slice(0, 50) || "Agent"} (via ${person})`;

/** Every Yjs update is stored with who made it: the audit trail and, later, per-actor replay. */
export function logChange(doc: string, who: Actor, update: Uint8Array) {
  if (deleted.has(doc)) return; // a stale session on a deleted paper must not leave rows behind
  store.addChange(doc, who.actor, who.kind, Date.now(), update.byteLength, update);
}

/** Change history, consecutive edits by the same actor folded into one row. */
export function history(doc: string, limit = 100) {
  const out: { actor: string; kind: string; from: number; to: number; edits: number; firstId: number; lastId: number }[] = [];
  const rows = store.recentChanges(doc, 2000);
  for (const [i, r] of rows.entries()) {
    const last = out.at(-1);
    const creation = i === rows.length - 1 && rows.length < 2000; // the paper's first edit stays its own row, or edits within a minute of it vanish into "Created the paper"
    if (last && !creation && last.actor === r.actor && last.kind === r.kind && last.from - r.at < 60_000) { last.from = r.at; last.edits++; last.firstId = r.id; }
    else out.push({ actor: r.actor, kind: r.kind, from: r.at, to: r.at, edits: 1, firstId: r.id, lastId: r.id });
  }
  return out.slice(0, limit);
}

/** The paper just before change `from` and just after change `to`, replayed from the change log (Yjs states). */
export function diffStates(doc: string, from: number, to: number) {
  const d = new Y.Doc();
  let before: Uint8Array | undefined;
  for (const u of store.updates(doc, to)) {
    if (!before && u.id >= from) before = Y.encodeStateAsUpdate(d);
    Y.applyUpdate(d, u.blob);
  }
  return { before: Buffer.from(before ?? Y.encodeStateAsUpdate(d)).toString("base64"), after: Buffer.from(Y.encodeStateAsUpdate(d)).toString("base64") };
}

export const MAX_VERSIONS = 100;
/** A named, stable version: a full copy of the paper as it is now, attributed to whoever saved it. */
export async function saveVersion(hp: Hocuspocus, doc: string, who: Actor, label: string, notes = "", by?: string) {
  notes = notes.trim().slice(0, 500);
  label = label.trim().slice(0, 80);
  if (!label) throw new HttpError(400, "Give the version a name");
  const conn = await hp.openDirectConnection(doc, who);
  try {
    // checked here, after the await and right before the insert, so two saves at once cannot both pass
    if (store.versions(doc).some((v) => v.label.toLowerCase() === label.toLowerCase())) throw new HttpError(409, `A version called “${label}” already exists`);
    if (store.countVersions(doc) >= MAX_VERSIONS) throw new HttpError(409, `At most ${MAX_VERSIONS} versions per paper`);
    store.addVersion(doc, label, who.actor, who.kind, Date.now(), Y.encodeStateAsUpdate(conn.document!), notes);
    const at = Date.now(); // tell everyone else with access, with the changelog
    for (const m of [store.owner(doc), ...store.members(doc).map((x) => x.id)]) if (m && m !== by) store.addNote(m, doc, "version", who.actor, label, notes, at);
    conn.document!.broadcastStateless(JSON.stringify({ type: "versions" })); // everyone with the paper open refreshes their list
  } finally { await conn.disconnect(); }
}
export const versions = (doc: string) => store.versions(doc);

// New comments and replies reach the inbox of everyone else on the paper. Editors write them straight into the Y.Doc, so the server
// compares the annotation ids it knew with what is there after each change; `who` is the authenticated actor, never the note's own `creator`.
const knownNotes = new Map<string, Set<string>>();
export const primeNotes = (doc: string, ydoc: Y.Doc) => { knownNotes.set(doc, new Set(ydoc.getMap("annotations").keys())); };
export const forgetNotes = (doc: string) => { knownNotes.delete(doc); };
export function notifyNotes(doc: string, ydoc: Y.Doc, who: Actor, at = Date.now()) {
  const known = knownNotes.get(doc);
  if (!known) return primeNotes(doc, ydoc);
  const map = ydoc.getMap("annotations") as Y.Map<{ motivation?: string; body?: { value?: unknown } }>;
  for (const [id, a] of map.entries()) {
    if (known.has(id)) continue;
    known.add(id);
    if (a?.motivation !== "commenting" && a?.motivation !== "replying") continue;
    const text = typeof a.body?.value === "string" ? a.body.value.trim().slice(0, 500) : "";
    for (const m of [store.owner(doc), ...store.members(doc).map((x) => x.id)]) if (m && m !== who.id) store.addNote(m, doc, a.motivation === "commenting" ? "comment" : "reply", who.actor, "", text, at);
  }
}
export const versionState = (doc: string, id: number) => store.version(doc, id);

/** Seed an empty paper with the starter template, its byline set to the creator. Returns whether it seeded. */
export function seedIfEmpty(ydoc: Y.Doc, creator?: string) {
  const frag = ydoc.getXmlFragment(FIELD);
  if (frag.length > 0) return false;
  const esc = (creator ?? "").replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  prosemirrorToYXmlFragment(parseRASH(creator ? sample.replace('content="Jane Doe"', `content="${esc}"`) : sample), frag); // the sample's lone placeholder author
  return true;
}

// A blank paper starts with two dummy authors and placeholder text with every kind of block, to type over.
const L1 = "Lorem ipsum dolor sit amet, consectetuer adipiscing elit. Ut purus elit, vestibulum ut, placerat ac, adipiscing vitae, felis. Curabitur dictum gravida mauris. Nam arcu libero, nonummy eget, consectetuer id, vulputate a, magna. Donec vehicula augue eu neque. Pellentesque habitant morbi tristique senectus et netus et malesuada fames ac turpis egestas. Mauris ut leo. Cras viverra metus rhoncus sem. Nulla et lectus vestibulum urna fringilla ultrices.";
const L2 = "Phasellus eu tellus sit amet tortor gravida placerat. Integer sapien est, iaculis in, pretium quis, viverra ac, nunc. Praesent eget sem vel leo ultrices bibendum. Aenean faucibus. Morbi dolor nulla, malesuada eu, pulvinar at, mollis ac, nulla. Curabitur auctor semper nulla. Donec varius orci eget risus. Duis nibh mi, congue eu, accumsan eleifend, sagittis quis, diam.";
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAPAAAAB4CAIAAABD1OhwAAAA+0lEQVR42u3SQQkAAAgEweufU3yawRoiA5Ng2XQNvBEJMDQYGgwNhsbQYGgwNBgaDI2hwdBgaDA0GBpDg6HB0GBoMDSGBkODocHQYGgMDYYGQ4OhwdAYGgwNhgZDg6ExNBgaDA2GxtBgaDA0GBoMjaHB0GBoMDQYGkODocHQYGgwNIYGQ4OhwdBgaAwNhgZDg6HB0BgaDA2GBkODoTE0GBoMDYYGQ2NoMDQYGgyNocHQYGgwNBgaQ4OhwdBgaDA0hgZDg6HB0GBoDA2GBkODocHQGBoMDYYGQ4OhMTQYGgwNhgZDY2gwNBgaDI2hVcDQYGgwNBgaQ4Oh4ZYFgSHt4LZnw4YAAAAASUVORK5CYII="; // a flat grey placeholder picture // a flat grey placeholder picture
const STARTER = `<section role="doc-abstract"><h1>Abstract</h1><p>${L1}</p></section>
<section id="sec-intro"><h1>Introduction</h1><p>${L2}</p><p>${L1}</p></section>
<section id="sec-headings"><h1>Headings: first level</h1><p>${L2} See <a href="#sec-headings">Section 2</a>.</p>
<section><h1>Headings: second level</h1><p>${L1}</p>
<section><h1>Headings: third level</h1><p>${L2}</p>
<section><h1>Paragraph</h1><p>${L1}</p></section></section></section></section>
<section id="sec-others"><h1>Examples of citations, figures, tables, references</h1>
<section><h1>Citations</h1><p>Here is an example of citations: some people thought a thing <a href="#b1">[1]</a>, <a href="#b3">[3]</a> but other people thought something else <a href="#b2">[2]</a>. Many people have speculated that if we knew exactly why Kour and Saabne <a href="#b2">[2]</a> thought this…</p></section>
<section><h1>Figures</h1><p>${L2} See <a href="#fig-1">Figure 1</a>. Here is how you add footnotes.<a href="#fn-1">1</a> ${L1}</p>
<figure id="fig-1"><p><img src="${PNG}" alt="Placeholder figure"/></p><figcaption>Sample figure caption.</figcaption></figure></section>
<section><h1>Tables</h1><p>See awesome <a href="#tab-1">Table 1</a>.</p>
<figure id="tab-1"><table><tr><th>Name</th><th>Description</th><th>Size (μm)</th></tr><tr><td>Dendrite</td><td>Input terminal</td><td>~100</td></tr><tr><td>Axon</td><td>Output terminal</td><td>~10</td></tr><tr><td>Soma</td><td>Cell body</td><td>up to 10^6</td></tr></table><figcaption>Sample table title.</figcaption></figure></section>
<section><h1>Lists</h1><ul><li><p>Lorem ipsum dolor sit amet</p></li><li><p>consectetur adipiscing elit.</p></li><li><p>Aliquam dignissim blandit est, in dictum tortor gravida eget. In ac rutrum magna.</p></li></ul></section></section>
<section role="doc-bibliography"><h1>References</h1><ul>
<li id="b1" role="doc-biblioentry"><p>Doe, J., Roe, R. (2024). Real-time segmentation of sample text. Journal of Examples, 1(1), 1-10.</p></li>
<li id="b2" role="doc-biblioentry"><p>Doe, J. (2023). Fast classification of example data. In: Proceedings of the Example Conference, pp. 11-20.</p></li>
<li id="b3" role="doc-biblioentry"><p>Roe, R., Doe, J. (2025). Estimate and replace: an example method. Example Press.</p></li></ul></section>
<section role="doc-endnotes"><h1>Notes</h1><ol><li id="fn-1" role="doc-endnote"><p>Sample of the first footnote.</p></li></ol></section>`;
const STARTER_HEAD = `<meta about="#author_1" typeof="schema:Person" property="schema:name" name="dc.creator" content="Ada Lovelace"/><link about="#author_1" property="schema:affiliation" href="#affiliation_1"/>
<meta about="#author_2" typeof="schema:Person" property="schema:name" name="dc.creator" content="Alan Turing"/><link about="#author_2" property="schema:affiliation" href="#affiliation_2"/>
<meta about="#affiliation_1" typeof="schema:Organization" property="schema:name" content="Department of Mathematics, University of London"/>
<meta about="#affiliation_2" typeof="schema:Organization" property="schema:name" content="Department of Computer Science, Example University"/>
<meta property="prism:keyword" content="First keyword"/><meta property="prism:keyword" content="Second keyword"/><meta property="prism:keyword" content="More"/>`;
/** A new paper owned by `owner`, from RASH HTML (blank when omitted). Returns its id. */
export function createPaper(owner: string, creator: Actor, html = rashShell("HTML is all you need", creator.actor, STARTER, STARTER_HEAD)) {
  const id = randomUUID(); // 122 random bits: an id nobody can guess
  const ydoc = new Y.Doc();
  const parsed = parseRASHWithSuggestions(html); // suggestion marks and comments in the file come back as marks + the annotations map
  prosemirrorToYXmlFragment(parsed.doc, ydoc.getXmlFragment(FIELD));
  for (const a of Object.values(parsed.annotations ?? {}) as { id: string }[]) ydoc.getMap("annotations").set(a.id, a);
  claimPaper(id, owner); // the cap, before anything is stored
  const state = Y.encodeStateAsUpdate(ydoc);
  storeState(id, state);
  logChange(id, creator, state); // the creator is its first author
  return id;
}

/** Bring papers saved by older versions up to the current header: title, subtitle, authors, keywords, head metadata. */
export function migrateHeader(ydoc: Y.Doc) {
  const frag = ydoc.getXmlFragment(FIELD);
  const at = (i: number) => { const n = frag.get(i); return n instanceof Y.XmlElement ? n.nodeName : ""; };
  if (at(0) !== "title") return; // not a paper (or empty): leave it alone
  if (at(1) !== "subtitle") frag.insert(Math.min(1, frag.length), [new Y.XmlElement("subtitle")]);
  if (at(3) !== "keywords") frag.insert(Math.min(3, frag.length), [new Y.XmlElement("keywords")]);
  if (at(4) !== "headmeta") frag.insert(Math.min(4, frag.length), [new Y.XmlElement("headmeta")]);
  migrateByline(frag.get(2));
}

/** The byline used to be one comma-separated line of text: make each name an author node. */
function migrateByline(old: unknown) {
  if (!(old instanceof Y.XmlElement) || old.nodeName !== "authors" || !(old.get(0) instanceof Y.XmlText)) return;
  const names = old.toArray().map((t) => (t instanceof Y.XmlText ? t.toDelta().map((d: { insert: unknown }) => d.insert).join("") : "")).join("").split(",");
  old.delete(0, old.length);
  old.insert(0, names.map((n) => n.trim()).filter(Boolean).map((n) => { const el = new Y.XmlElement("author"); el.setAttribute("name", n); return el; }));
}

// Optional cap on papers per person (archived papers still count, so archiving can't dodge it). 0 or unset = no cap.
export const MAX_PAPERS = Number(process.env.MAX_PAPERS ?? 0);
/** Who a sign-in key (an account's email; in dev, any name) is: a random id kept in the database. Papers, members and keys use it, and it is safe to show to others (members list). */
export const ownerOf = (code: string) => {
  const h = createHash("sha256").update(code).digest("hex");
  return store.identity(h, h.slice(0, 16)); // the second argument is the old derived id, migrated on first sight
};

export const hasPaper = (id: string) => store.owner(id) !== undefined;
/** The owner, or someone they shared the paper with. */
export const canAccess = (id: string, who: string) => store.canAccess(id, who);
export const ROLES = ["editor", "commenter", "viewer"] as const;
/** Only the owner and editors change a paper or save versions. Commenters comment and suggest through REST (their socket is read-only). */
export const canWrite = (id: string, who: string) => { const r = store.roleOf(id, who); return r === "owner" || r === "editor"; };
export const roleOf = (id: string, who: string) => store.roleOf(id, who) ?? "viewer";
export const canComment = (id: string, who: string) => { const r = store.roleOf(id, who); return r === "owner" || r === "editor" || r === "commenter"; };
export const requireComment = (id: string, who: string) => { if (!canComment(id, who)) throw new HttpError(403, "Viewers can read this paper but not comment"); };
export const requireWrite = (id: string, who: string) => { if (!canWrite(id, who)) throw new HttpError(403, "You can read this paper but not change it"); };

/** Open-or-create gate: first open claims the paper for `owner` unless they're at the cap; someone else's paper is refused. */
export function claimPaper(id: string, owner: string) {
  if (deleted.has(id)) throw new HttpError(404, "This paper was deleted"); // a closed tab reconnecting must not re-create it (and eat a slot)
  if (hasPaper(id)) {
    if (!canAccess(id, owner)) throw new HttpError(403, "Not your paper");
    return;
  }
  if (MAX_PAPERS && store.countOwned(owner) >= MAX_PAPERS) throw new HttpError(403, `Paper limit: ${MAX_PAPERS} papers per person`);
  store.addPaper(id, owner);
}

/** Give papers that predate ownership to `owner`. Dev only (see index.ts): in production, backfill deliberately. */
export const adoptOrphans = (owner: string) => store.adoptOrphans(owner);

const ownerOnly = (id: string, owner: string) => { if (store.owner(id) !== owner) throw new HttpError(404, "No such paper"); };

export function setMeta(id: string, owner: string, patch: { tags?: unknown; archived?: unknown }) {
  ownerOnly(id, owner);
  if (patch.tags !== undefined) {
    if (!Array.isArray(patch.tags) || patch.tags.length > 5 || patch.tags.some((t) => typeof t !== "string" || !t.trim() || t.length > 24)) throw new HttpError(400, "Up to 5 tags of 1-24 characters");
    store.setTags(id, [...new Set(patch.tags.map((t: string) => t.trim()))]);
  }
  if (patch.archived !== undefined) store.setArchived(id, !!patch.archived);
}

/** Give another person access (by their member id, see index.ts). Shared papers don't count against their cap. */
export function addMember(id: string, owner: string, member: string, name: string, role: string = "editor", by = "") {
  ownerOnly(id, owner);
  if (!(ROLES as readonly string[]).includes(role)) throw new HttpError(400, `Role must be one of ${ROLES.join(", ")}`);
  if (member === owner) throw new HttpError(400, "That's you: you already own this paper");
  const isNew = !store.canAccess(id, member);
  store.addMember(id, member, name.slice(0, 80), role);
  if (isNew) store.addNote(member, id, "share", by, "", "", Date.now());
}
export const notes = (member: string) => store.notes(member);
export const markNotesSeen = (member: string) => store.markNotesSeen(member);
/** Who has access besides the owner. Member ids are opaque; the owner uses them to remove one person. */
export function members(id: string, owner: string) { ownerOnly(id, owner); return store.members(id); }
export function removeMember(id: string, owner: string, member: string) { ownerOnly(id, owner); store.removeMember(id, member); }

/** Permanently remove a paper and its change history. Irreversible; the UI confirms first. */
export function deletePaper(id: string, owner: string) {
  ownerOnly(id, owner);
  deleted.add(id);
  store.removePaper(id);
}

/** The owner's papers with title, last editor, tags and archive flag, newest first. shortcut: decodes each doc per request; add a title column when lists get long. */
export function listPapers(owner: string) {
  return store.listFor(owner).map((r) => {
    let title = "";
    try { const d = new Y.Doc(); Y.applyUpdate(d, r.state); title = read(d).firstChild?.textContent.trim() ?? ""; } catch { /* unreadable doc: listed untitled */ }
    const contributors = store.contributors(r.id); // the change log's actors: people and agents who edited
    // Authors are the people who worked on the file (not the byline); "System" seeding and agents don't count.
    return { authors: contributors.filter((c) => c.kind === "human").map((c) => c.actor), contributors: contributors.map((c) => c.actor), edits: contributors.reduce((t, c) => t + c.n, 0), id: r.id, title, updated_at: r.updated_at, actor: store.lastActor(r.id), tags: JSON.parse(r.tags) as string[], archived: !!r.archived, shared: r.owner !== owner, role: roleOf(r.id, owner), sharing: !!r.sharing };
  });
}

export const read = (ydoc: Y.Doc): PMNode => yXmlFragmentToProseMirrorRootNode(ydoc.getXmlFragment(FIELD), schema);

/** The server is the authority on what a paper may contain: a client can skip the web code and write the Y.Doc over the websocket, and papers stored before sanitizing existed may hold unsafe URLs. Rewrites the doc cleaned when it is not; returns whether it did. */
export function scrub(ydoc: Y.Doc, origin = "sanitize") {
  try {
    const cur = read(ydoc), clean = sanitizeDoc(cur);
    if (clean === cur) return false;
    ydoc.transact(() => updateYFragment(ydoc, ydoc.getXmlFragment(FIELD), clean, { mapping: new Map(), isOMark: new Map() }), origin);
    return true;
  } catch (e) { console.error("sanitize failed:", e); return false; } // an unreadable doc is left as it is
}

/** Every annotation (comments, replies) of a paper, as plain objects. */
export const notesOf = (ydoc: Y.Doc): Record<string, unknown> => ydoc.getMap("annotations").toJSON();

/** Apply an edit as `who`. Only the changed nodes are rewritten, so live cursors and other people's work survive.
 * Agents (and `suggest`) never change text directly: the new doc is stored as suggestion marks. Non-text changes can't be suggested and apply directly (`direct`).
 * `direct` forces a plain write (accept/reject, comment marks); `after` runs in the same transaction (annotations). */
export async function edit(hp: Hocuspocus, name: string, who: Actor, change: (doc: PMNode) => PMNode, opts: { suggest?: boolean; direct?: boolean; id?: string; after?: (ydoc: Y.Doc) => void } = {}) {
  const conn = await hp.openDirectConnection(name, who);
  try {
    let error: unknown, direct = true;
    await conn.transact((ydoc) => {
      try {
        const cur = read(ydoc);
        let next = sanitizeDoc(change(cur)); // whatever the input (HTML pane, agent, import), unsafe URLs and head items never get stored
        if (who.kind === "agent" && !opts.direct) next = stripForeignMarkup(cur, next); // forged suggestion/comment marks cannot ride in on an agent's input
        next.check(); // trust boundary: never write a doc that violates the RASH schema
        let out = next;
        if (!opts.direct && (who.kind === "agent" || opts.suggest)) {
          const s = asSuggestions(cur, next, { by: who.actor, agent: who.kind === "agent", ...(opts.id && { id: () => opts.id! }) });
          out = s.doc; direct = s.direct; out.check();
          if (who.kind === "agent" && (s.direct || s.whole)) throw new HttpError(403, "Agents only suggest: a change to figures, tables, code, formulas or the header cannot be made by an agent. Suggest a text change, or leave a comment for a person.");
          if (s.whole && who.kind === "agent" && suggestibleView(cur) !== suggestibleView(next)) throw new HttpError(422, "Edit rejected: it changes body text together with content that cannot be suggested (header, or a removed figure, table or code block). Make those changes in separate edits.");
        }
        if (who.kind === "agent") { // ...and an agent may not leave the paper less valid RASH than it found it (suggested view and original-text view)
          const had = new Set(rashProblems(cur)), added = [...rashProblems(next), ...rashProblems(original(out))].filter((p) => !had.has(p));
          if (added.length) throw new HttpError(422, `Edit rejected, it would break RASH: ${[...new Set(added)].join("; ")}`);
        }
        updateYFragment(ydoc, ydoc.getXmlFragment(FIELD), out, { mapping: new Map(), isOMark: new Map() });
        opts.after?.(ydoc);
      } catch (e) { error = e; }
    });
    if (error && who.kind === "agent") console.warn(`[rejected op] ${who.actor} on ${name}: ${(error as Error).message}`); // every refused agent write is logged with who tried it
    if (error) throw error instanceof HttpError ? error : new HttpError(422, `Edit rejected: ${(error as Error).message}`);
    return { direct };
  } finally {
    await conn.disconnect();
  }
}

// ---------- comments and suggestions: threads live in the Y.Map "annotations" ----------
const short = () => randomUUID().slice(0, 8);
const note = (who: Actor, text: string, motivation: "commenting" | "replying", target: object, id: string) => ({
  id, motivation, creator: { type: who.kind === "agent" ? "Software" : "Person", name: who.actor, id: who.id ?? who.actor }, created: new Date().toISOString(),
  body: { type: "TextualBody", value: text }, target, ...(motivation === "commenting" && { "writ:status": "open" }),
});
const clean = (t: unknown, max = 5000) => { if (typeof t !== "string" || !t.trim() || t.length > max) throw new HttpError(400, `Text is required (at most ${max} characters)`); return t; };

/** Where `quote` (exactly once in the paper) or the heading of `section` sits. */
function locate(doc: PMNode, quote?: string, section?: string) {
  if (section) {
    const hit = findSection(doc, section);
    if (!hit) throw new HttpError(404, `No section "${section}"`);
    let r: { from: number; to: number } | undefined;
    hit.node.descendants((n, p) => { if (!r && n.isTextblock && n.content.size) r = { from: hit.pos + 2 + p, to: hit.pos + 2 + p + n.content.size }; return !r; });
    if (!r) throw new HttpError(404, "That section has no text to anchor to");
    return r;
  }
  if (typeof quote !== "string" || !quote) throw new HttpError(400, "Give a quote or a section");
  const found: { from: number; to: number }[] = [];
  doc.descendants((n, pos) => {
    if (!n.isTextblock) return;
    const t = n.textBetween(0, n.content.size, "", "\ufffc");
    for (let i = t.indexOf(quote); i >= 0; i = t.indexOf(quote, i + 1)) found.push({ from: pos + 1 + i, to: pos + 1 + i + quote.length });
    return false;
  });
  if (!found.length) throw new HttpError(404, "That quote is not in the paper");
  if (found.length > 1) throw new HttpError(409, "That quote occurs more than once: add surrounding words");
  return found[0];
}

/** Change annotations only (replies, resolving): the paper's text is untouched. */
async function annotate(hp: Hocuspocus, name: string, who: Actor, fn: (map: Y.Map<unknown>, doc: PMNode) => void) {
  const conn = await hp.openDirectConnection(name, who);
  try {
    let error: unknown;
    await conn.transact((ydoc) => { try { fn(ydoc.getMap("annotations"), read(ydoc)); } catch (e) { error = e; } });
    if (error) throw error;
  } finally { await conn.disconnect(); }
}
const exists = (map: Y.Map<unknown>, doc: PMNode, id: string) => map.has(id) || suggestions(doc).some((s) => s.id === id);

/** A root comment on a quote or a section heading, or a reply (`parent`: a comment or suggestion id). Returns the new id. */
export async function addComment(hp: Hocuspocus, name: string, who: Actor, a: { quote?: string; section?: string; text: unknown; parent?: string }) {
  const text = clean(a.text);
  if (a.parent) {
    const id = `r-${short()}`;
    await annotate(hp, name, who, (map, doc) => { if (!exists(map, doc, a.parent!)) throw new HttpError(404, "No such comment or suggestion"); map.set(id, note(who, text, "replying", { id: a.parent }, id)); });
    return id;
  }
  const id = `c-${short()}`;
  let target: object = {};
  await edit(hp, name, who, (doc) => {
    const { from, to } = locate(doc, a.quote, a.section), block = doc.resolve(from).parent, off = doc.resolve(from).parentOffset;
    const t = block.textBetween(0, block.content.size, "", "\ufffc");
    target = { selector: { type: "TextQuoteSelector", exact: doc.textBetween(from, to, "", "\ufffc"), prefix: t.slice(Math.max(0, off - 32), off), suffix: t.slice(off + (to - from), off + (to - from) + 32) } };
    return new Transform(doc).addMark(from, to, schema.marks.comment.create({ id })).doc;
  }, { direct: true, after: (ydoc) => { ydoc.getMap("annotations").set(id, note(who, text, "commenting", target, id)); } });
  return id;
}

/** Suggest replacing `quote` (exactly once) with `replacement`, as `who`, whatever their kind. Optional first comment on the suggestion. */
export async function suggestEdit(hp: Hocuspocus, name: string, who: Actor, a: { quote: string; replacement: unknown; comment?: unknown }) {
  if (typeof a.replacement !== "string") throw new HttpError(400, "replacement is required");
  const id = `s-${short()}`, comment = a.comment ? clean(a.comment) : "";
  await edit(hp, name, who, (doc) => {
    const { from, to } = locate(doc, a.quote), tr = new Transform(doc);
    return (a.replacement ? tr.replaceWith(from, to, schema.text(a.replacement as string, doc.nodeAt(from)?.marks)) : tr.delete(from, to)).doc;
  }, { suggest: true, id, after: (ydoc) => { if (comment) { const r = `r-${short()}`; ydoc.getMap("annotations").set(r, note(who, comment, "replying", { id }, r)); } } });
  return id;
}

/** An agent's (or anyone's) text suggestion inside one section: `find` (exactly once there) becomes `replace`, with an optional first comment. Never applied directly. */
export async function suggestInSection(hp: Hocuspocus, name: string, who: Actor, a: { key: string; find: string; replace: string; comment?: unknown }) {
  const id = `s-${short()}`, comment = a.comment ? clean(a.comment) : "";
  await edit(hp, name, who, ops.editText(a.key, a.find, a.replace), { suggest: true, id, after: (ydoc) => { if (comment) { const r = `r-${short()}`; ydoc.getMap("annotations").set(r, note(who, comment, "replying", { id }, r)); } } });
  return id;
}

/** Accept or reject a suggestion. People with write access only: agents suggest, they never decide. */
export async function decideSuggestion(hp: Hocuspocus, name: string, who: Actor, id: string, accept: boolean) {
  if (who.kind === "agent") throw new HttpError(403, "Agents can suggest but not accept or reject: a person decides");
  await edit(hp, name, who, (doc) => {
    const tr = new Transform(doc);
    if (!(accept ? acceptSuggestion : rejectSuggestion)(tr, id)) throw new HttpError(404, "No such suggestion");
    return tr.doc;
  }, { direct: true });
}

/** Resolve (or reopen) a root comment. People with write access only. */
export async function resolveComment(hp: Hocuspocus, name: string, who: Actor, id: string, status: "resolved" | "open" = "resolved") {
  if (who.kind === "agent") throw new HttpError(403, "Agents can comment and reply but not resolve: a person decides");
  await annotate(hp, name, who, (map) => {
    const c = map.get(id) as { motivation?: string } | undefined;
    if (!c || c.motivation !== "commenting") throw new HttpError(404, "No such comment");
    map.set(id, { ...c, "writ:status": status });
  });
}
