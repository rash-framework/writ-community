// Everything the server keeps, behind one interface. Rules live in papers.ts; this file is storage only, so a Postgres
// adapter is a second implementation of `Store`, not a rewrite.
import { DatabaseSync } from "node:sqlite";
import { randomBytes } from "node:crypto";

export type PaperRow = { id: string; state: Uint8Array; updated_at: number; tags: string; archived: number; owner: string; sharing: number };

export interface Store {
  // paper content (the Yjs state)
  loadState(id: string): Uint8Array | null;
  saveState(id: string, state: Uint8Array, at: number): void;
  // the attributed change log
  addChange(doc: string, actor: string, kind: string, at: number, bytes: number, blob: Uint8Array): void;
  recentChanges(doc: string, limit: number): { id: number; actor: string; kind: string; at: number }[];
  updates(doc: string, upTo: number): { id: number; blob: Uint8Array }[]; // the raw Yjs updates in order, to replay the paper at any point
  contributors(doc: string): { actor: string; kind: string; n: number }[]; // oldest first
  lastActor(doc: string): string;
  // named, stable versions: a full copy of the paper's Yjs state at a moment, with who saved it
  addVersion(doc: string, label: string, actor: string, kind: string, at: number, state: Uint8Array, notes?: string): void;
  versions(doc: string): { id: number; label: string; notes: string; actor: string; kind: string; at: number }[]; // newest first
  version(doc: string, id: number): Uint8Array | null;
  countVersions(doc: string): number;
  // who owns what
  owner(id: string): string | undefined;
  addPaper(id: string, owner: string): void;
  countOwned(owner: string): number;
  canAccess(id: string, who: string): boolean;
  /** "owner", a member's role, or undefined for no access. */
  roleOf(id: string, who: string): string | undefined;
  setTags(id: string, tags: string[]): void;
  setArchived(id: string, archived: boolean): void;
  adoptOrphans(owner: string): void;
  listFor(owner: string): PaperRow[];
  // sharing
  addMember(id: string, member: string, name: string, role?: string): void;
  members(id: string): { id: string; name: string; role: string }[];
  removeMember(id: string, member: string): void;
  // deletion: a tombstone and every row of the paper
  deletedIds(): string[];
  removePaper(id: string): void;
  // a person's random id: what papers, members and keys point at. The code's hash only looks it up and is never shown.
  identity(codeHash: string, legacyId: string): string;
  // a person's agent key (hashed)
  // keys expire at `expires` (ms). `invite` is a legacy column kept so existing databases stay compatible; Community always writes false
  // an agent key belongs to one paper and one person: it opens that paper only, with that person's role
  replacePaperKey(paper: string, owner: string, hash: string, name: string, invite: boolean, expires: number): void;
  paperKeyByHash(hash: string): { paper: string; owner: string; name: string; invite: number; expires: number } | undefined;
  // a person's editor key (hashed): lets their editor (VS Code) write as them. Separate from the agent key, which writes as an agent.
  replaceEditorKey(owner: string, hash: string, name: string, invite: boolean, expires: number): void;
  editorKeyByHash(hash: string): { owner: string; name: string; invite: number; expires: number } | undefined;
  // signed-in people, so a paper can be shared with them by email
  // a person's inbox: papers shared with them and new versions (with their changelog) of papers they can open
  addNote(member: string, paper: string, kind: string, actor: string, label: string, notes: string, at: number): void;
  notes(member: string): { id: number; paper: string; kind: string; actor: string; label: string; notes: string; at: number; seen: number }[]; // newest first, last 50
  markNotesSeen(member: string): void;
  // built-in login: accounts (email, scrypt "salt:hash") and their sign-in sessions (hashed tokens)
  setAccount(email: string, name: string, pass: string): void;
  account(email: string): { email: string; name: string; pass: string } | undefined;
  accountCount(): number;
  removeAccount(email: string, member: string): void; // also ends their sessions and revokes their keys
  addSession(hash: string, email: string, expires: number): void;
  session(hash: string, now: number): { email: string; name: string; expires: number } | undefined;
  removeSession(hash: string): void;
  // people who signed in through another service (auth/identity.ts): its name, their id and handle there, and their account email
  setLinkedAccount(provider: string, id: string, email: string, handle: string, name: string): void;
  removeLinkedAccount(provider: string, id: string): void;
  linkedAccounts(): { provider: string; id: string; email: string; handle: string; name: string }[]; // only those whose account still exists, by name
}

// shortcut: one SQLite file; add a Postgres adapter when there is more than one server instance or accounts need it.
export function sqliteStore(path: string): Store {
  // WAL: a backup (or any reader) never blocks a write; the timeout covers the moment a checkpoint needs the lock.
  const db = new DatabaseSync(path, { timeout: 5000 });
  db.exec("PRAGMA journal_mode = WAL");
  db.exec(`
    CREATE TABLE IF NOT EXISTS documents (name TEXT PRIMARY KEY, state BLOB NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS changes (
      id INTEGER PRIMARY KEY AUTOINCREMENT, doc TEXT NOT NULL, actor TEXT NOT NULL, kind TEXT NOT NULL,
      at INTEGER NOT NULL, bytes INTEGER NOT NULL, update_blob BLOB NOT NULL);
    CREATE TABLE IF NOT EXISTS versions (
      id INTEGER PRIMARY KEY AUTOINCREMENT, doc TEXT NOT NULL, label TEXT NOT NULL, actor TEXT NOT NULL, kind TEXT NOT NULL,
      at INTEGER NOT NULL, state BLOB NOT NULL);
    CREATE INDEX IF NOT EXISTS versions_doc ON versions(doc, id);
    CREATE INDEX IF NOT EXISTS changes_doc ON changes(doc, id);
    CREATE TABLE IF NOT EXISTS paper_meta (id TEXT PRIMARY KEY, owner TEXT NOT NULL, tags TEXT NOT NULL DEFAULT '[]', archived INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS paper_members (id TEXT NOT NULL, member TEXT NOT NULL, PRIMARY KEY (id, member));
    CREATE TABLE IF NOT EXISTS editor_keys (hash TEXT PRIMARY KEY, owner TEXT NOT NULL UNIQUE, name TEXT NOT NULL, invite INTEGER NOT NULL DEFAULT 0, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS paper_keys (hash TEXT PRIMARY KEY, paper TEXT NOT NULL, owner TEXT NOT NULL, name TEXT NOT NULL, invite INTEGER NOT NULL DEFAULT 0, expires INTEGER NOT NULL, UNIQUE (paper, owner));
    CREATE TABLE IF NOT EXISTS agent_keys (hash TEXT PRIMARY KEY, owner TEXT NOT NULL UNIQUE, name TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS deleted_papers (id TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS identities (code_hash TEXT PRIMARY KEY, member_id TEXT NOT NULL UNIQUE);
    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT, member TEXT NOT NULL, paper TEXT NOT NULL, kind TEXT NOT NULL, actor TEXT NOT NULL,
      label TEXT NOT NULL, notes TEXT NOT NULL, at INTEGER NOT NULL, seen INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS notifications_member ON notifications(member, id);
    CREATE TABLE IF NOT EXISTS accounts (email TEXT PRIMARY KEY, name TEXT NOT NULL, pass TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, email TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS linked_accounts (provider TEXT NOT NULL, id TEXT NOT NULL, email TEXT NOT NULL, handle TEXT NOT NULL, name TEXT NOT NULL, PRIMARY KEY (provider, id));
  `);
  // shortcut: carries over the pre-release discord_users table from the PR's own deployments; drop once those have started once.
  try { db.exec("INSERT OR IGNORE INTO linked_accounts SELECT 'discord', id, email, username, name FROM discord_users; DROP TABLE discord_users"); } catch { /* no such table */ }
  try { db.exec("ALTER TABLE versions ADD COLUMN notes TEXT NOT NULL DEFAULT ''"); } catch { /* already there */ }
  try { db.exec("ALTER TABLE paper_members ADD COLUMN name TEXT NOT NULL DEFAULT ''"); } catch { /* already there */ }
  const all = <T>(sql: string, ...a: any[]) => db.prepare(sql).all(...a) as T[];
  const one = <T>(sql: string, ...a: any[]) => db.prepare(sql).get(...a) as T | undefined;
  const run = (sql: string, ...a: any[]) => { db.prepare(sql).run(...a); };
  if (!all<{ name: string }>("PRAGMA table_info(paper_members)").some((c) => c.name === "role")) db.exec("ALTER TABLE paper_members ADD COLUMN role TEXT NOT NULL DEFAULT 'editor'"); // existing members stay editors

  if (!all<{ name: string }>("PRAGMA table_info(agent_keys)").some((c) => c.name === "expires")) { // keys that exist now expire 30 days from this upgrade
    db.exec("ALTER TABLE agent_keys ADD COLUMN invite INTEGER NOT NULL DEFAULT 0");
    db.exec(`ALTER TABLE agent_keys ADD COLUMN expires INTEGER NOT NULL DEFAULT ${Date.now() + 30 * 864e5}`);
  }

  return {
    loadState: (id) => one<{ state: Uint8Array }>("SELECT state FROM documents WHERE name = ?", id)?.state ?? null,
    saveState: (id, state, at) => run("INSERT INTO documents (name, state, updated_at) VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at", id, state, at),
    addChange: (doc, actor, kind, at, bytes, blob) => run("INSERT INTO changes (doc, actor, kind, at, bytes, update_blob) VALUES (?, ?, ?, ?, ?, ?)", doc, actor, kind, at, bytes, blob),
    recentChanges: (doc, limit) => all("SELECT id, actor, kind, at FROM changes WHERE doc = ? ORDER BY id DESC LIMIT ?", doc, limit),
    updates: (doc, upTo) => all("SELECT id, update_blob blob FROM changes WHERE doc = ? AND id <= ? ORDER BY id", doc, upTo),
    contributors: (doc) => all("SELECT actor, kind, COUNT(*) n FROM changes WHERE doc = ? GROUP BY actor, kind ORDER BY MIN(id)", doc),
    lastActor: (doc) => one<{ actor: string }>("SELECT actor FROM changes WHERE doc = ? ORDER BY id DESC LIMIT 1", doc)?.actor ?? "",
    addVersion: (doc, label, actor, kind, at, state, notes = "") => run("INSERT INTO versions (doc, label, actor, kind, at, state, notes) VALUES (?, ?, ?, ?, ?, ?, ?)", doc, label, actor, kind, at, state, notes),
    addNote: (member, paper, kind, actor, label, notes, at) => run("INSERT INTO notifications (member, paper, kind, actor, label, notes, at) VALUES (?, ?, ?, ?, ?, ?, ?)", member, paper, kind, actor, label, notes, at),
    notes: (member) => all("SELECT id, paper, kind, actor, label, notes, at, seen FROM notifications WHERE member = ? ORDER BY id DESC LIMIT 50", member),
    markNotesSeen: (member) => run("UPDATE notifications SET seen = 1 WHERE member = ?", member),
    versions: (doc) => all("SELECT id, label, notes, actor, kind, at FROM versions WHERE doc = ? ORDER BY id DESC", doc),
    version: (doc, id) => one<{ state: Uint8Array }>("SELECT state FROM versions WHERE doc = ? AND id = ?", doc, id)?.state ?? null,
    countVersions: (doc) => one<{ n: number }>("SELECT COUNT(*) n FROM versions WHERE doc = ?", doc)!.n,
    owner: (id) => one<{ owner: string }>("SELECT owner FROM paper_meta WHERE id = ?", id)?.owner,
    addPaper: (id, owner) => run("INSERT INTO paper_meta (id, owner) VALUES (?, ?)", id, owner),
    countOwned: (owner) => one<{ n: number }>("SELECT COUNT(*) n FROM paper_meta WHERE owner = ?", owner)!.n,
    canAccess: (id, who) => !!one("SELECT 1 FROM paper_meta WHERE id = ?1 AND owner = ?2 UNION SELECT 1 FROM paper_members WHERE id = ?1 AND member = ?2", id, who),
    roleOf: (id, who) => one<{ r: string }>("SELECT 'owner' r FROM paper_meta WHERE id = ?1 AND owner = ?2 UNION ALL SELECT role FROM paper_members WHERE id = ?1 AND member = ?2", id, who)?.r,
    setTags: (id, tags) => run("UPDATE paper_meta SET tags = ? WHERE id = ?", JSON.stringify(tags), id),
    setArchived: (id, archived) => run("UPDATE paper_meta SET archived = ? WHERE id = ?", archived ? 1 : 0, id),
    adoptOrphans: (owner) => run("INSERT INTO paper_meta (id, owner) SELECT name, ? FROM documents WHERE name NOT IN (SELECT id FROM paper_meta)", owner),
    listFor: (owner) => all("SELECT d.name id, d.state, d.updated_at, m.tags, m.archived, m.owner, EXISTS (SELECT 1 FROM paper_members x WHERE x.id = m.id) sharing FROM documents d JOIN paper_meta m ON m.id = d.name WHERE m.owner = ?1 OR m.id IN (SELECT id FROM paper_members WHERE member = ?1) ORDER BY d.updated_at DESC", owner),
    addMember: (id, member, name, role = "editor") => run("INSERT INTO paper_members (id, member, name, role) VALUES (?, ?, ?, ?) ON CONFLICT(id, member) DO UPDATE SET name = excluded.name, role = excluded.role", id, member, name, role),
    members: (id) => all("SELECT member id, name, role FROM paper_members WHERE id = ? ORDER BY rowid", id),
    removeMember: (id, member) => run("DELETE FROM paper_members WHERE id = ? AND member = ?", id, member),
    deletedIds: () => all<{ id: string }>("SELECT id FROM deleted_papers").map((r) => r.id),
    removePaper(id) {
      run("INSERT OR IGNORE INTO deleted_papers (id) VALUES (?)", id);
      for (const t of ["documents WHERE name", "changes WHERE doc", "versions WHERE doc", "paper_meta WHERE id", "paper_members WHERE id", "notifications WHERE paper", "paper_keys WHERE paper"]) run(`DELETE FROM ${t} = ?`, id); // fixed table names, never user input
    },
    identity(codeHash, legacyId) {
      const known = one<{ member_id: string }>("SELECT member_id FROM identities WHERE code_hash = ?", codeHash);
      if (known) return known.member_id;
      const id = randomBytes(12).toString("hex"); // random and unrelated to the code, so showing it to others leaks nothing
      db.exec("BEGIN");
      try { // ids that used to be derived from the code (sha256 prefix) are replaced everywhere they were stored
        run("UPDATE paper_meta SET owner = ? WHERE owner = ?", id, legacyId);
        run("UPDATE paper_members SET member = ? WHERE member = ?", id, legacyId);
        run("UPDATE agent_keys SET owner = ? WHERE owner = ?", id, legacyId); run("UPDATE paper_keys SET owner = ? WHERE owner = ?", id, legacyId);
        run("INSERT INTO identities (code_hash, member_id) VALUES (?, ?)", codeHash, id);
        db.exec("COMMIT");
      } catch (e) { db.exec("ROLLBACK"); throw e; }
      return id;
    },
    replacePaperKey(paper, owner, hash, name, invite, expires) { run("DELETE FROM paper_keys WHERE paper = ? AND owner = ?", paper, owner); run("INSERT INTO paper_keys (hash, paper, owner, name, invite, expires) VALUES (?, ?, ?, ?, ?, ?)", hash, paper, owner, name, invite ? 1 : 0, expires); },
    replaceEditorKey(owner, hash, name, invite, expires) { run("DELETE FROM editor_keys WHERE owner = ?", owner); run("INSERT INTO editor_keys (hash, owner, name, invite, expires) VALUES (?, ?, ?, ?, ?)", hash, owner, name, invite ? 1 : 0, expires); },
    editorKeyByHash: (hash) => one("SELECT owner, name, invite, expires FROM editor_keys WHERE hash = ?", hash),
    paperKeyByHash: (hash) => one("SELECT paper, owner, name, invite, expires FROM paper_keys WHERE hash = ?", hash),
    setAccount(email, name, pass) { run("DELETE FROM sessions WHERE email = ?", email); run("INSERT INTO accounts (email, name, pass) VALUES (?, ?, ?) ON CONFLICT(email) DO UPDATE SET name = excluded.name, pass = excluded.pass", email, name, pass); }, // a new password signs out every open session
    account: (email) => one("SELECT email, name, pass FROM accounts WHERE email = ?", email),
    accountCount: () => (one("SELECT COUNT(*) n FROM accounts") as { n: number }).n,
    removeAccount(email, member) {
      run("DELETE FROM accounts WHERE email = ?", email); run("DELETE FROM sessions WHERE email = ?", email);
      run("DELETE FROM editor_keys WHERE owner = ?", member); run("DELETE FROM paper_keys WHERE owner = ?", member); run("DELETE FROM linked_accounts WHERE email = ?", email);
    },
    addSession(hash, email, expires) { run("DELETE FROM sessions WHERE expires < ?", Date.now()); run("INSERT INTO sessions (hash, email, expires) VALUES (?, ?, ?)", hash, email, expires); },
    session: (hash, now) => one("SELECT s.email, a.name, s.expires FROM sessions s JOIN accounts a ON a.email = s.email WHERE s.hash = ? AND s.expires >= ?", hash, now),
    removeSession: (hash) => run("DELETE FROM sessions WHERE hash = ?", hash),
    setLinkedAccount: (provider, id, email, handle, name) => run("INSERT INTO linked_accounts (provider, id, email, handle, name) VALUES (?, ?, ?, ?, ?) ON CONFLICT(provider, id) DO UPDATE SET email = excluded.email, handle = excluded.handle, name = excluded.name", provider, id, email, handle, name),
    removeLinkedAccount: (provider, id) => run("DELETE FROM linked_accounts WHERE provider = ? AND id = ?", provider, id),
    linkedAccounts: () => all("SELECT i.provider, i.id, i.email, i.handle, i.name FROM linked_accounts i JOIN accounts a ON a.email = i.email ORDER BY i.name COLLATE NOCASE"),
  };
}
