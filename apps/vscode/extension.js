// Edit a Writ paper from VS Code / VSCodium: the paper is the virtual file writ:/<paper>.html (its RASH HTML).
// Reads: GET /api/papers/:id. Saves: PUT /api/papers/:id/source, as you (your editor key); the server sanitizes, diffs against the live paper and
// rewrites only what changed, so collaborators keep their cursors. Everything is attributed to you, exactly like the web editor.
// shortcut: changes by others are picked up by polling (writ.pollSeconds), not over the Yjs websocket, and presence is not shown; upgrade to a Hocuspocus client.
const vscode = require("vscode");

const KEY = "writ.code";
const enc = new TextEncoder(), dec = new TextDecoder();

class WritFs {
  constructor(ctx) { this.ctx = ctx; this._emitter = new vscode.EventEmitter(); this.onDidChangeFile = this._emitter.event; this.cache = new Map(); }
  server() { return String(vscode.workspace.getConfiguration("writ").get("server")).replace(/\/$/, ""); }
  id(uri) { const m = /^\/([\w-]{1,64})\.html$/.exec(uri.path); if (!m) throw vscode.FileSystemError.FileNotFound(uri); return m[1]; }
  async call(path, init = {}) {
    const code = await this.ctx.secrets.get(KEY);
    if (!code) throw vscode.FileSystemError.NoPermissions("Run “Writ: Open paper” and paste your Writ editor key first");
    const r = await fetch(this.server() + path, { ...init, headers: { Authorization: `Bearer ${code}` } });
    if (r.status === 401) { await this.ctx.secrets.delete(KEY); throw vscode.FileSystemError.NoPermissions("Writ: the key is wrong or expired; make a new one in Writ"); }
    if (r.status === 403) throw vscode.FileSystemError.NoPermissions("You can read this paper but not change it");
    if (r.status === 404) throw vscode.FileSystemError.FileNotFound(path);
    if (!r.ok) throw new Error(`Writ: ${await r.text()}`);
    return r;
  }
  watch(uri) {
    const id = this.id(uri), every = Math.max(2, Number(vscode.workspace.getConfiguration("writ").get("pollSeconds")) || 5) * 1000;
    const t = setInterval(async () => {
      try {
        const text = await (await this.call(`/api/papers/${id}`)).text();
        if (this.cache.has(id) && this.cache.get(id).text !== text) { this.cache.set(id, { text, mtime: Date.now() }); this._emitter.fire([{ type: vscode.FileChangeType.Changed, uri }]); }
      } catch { /* offline or signed out: try again next time */ }
    }, every);
    return new vscode.Disposable(() => clearInterval(t));
  }
  stat(uri) { if (uri.path === "/") return { type: vscode.FileType.Directory, ctime: 0, mtime: 0, size: 0 }; const c = this.cache.get(this.id(uri)); return { type: vscode.FileType.File, ctime: 0, mtime: c?.mtime ?? 0, size: c ? enc.encode(c.text).length : 0 }; }
  readDirectory() { return []; }
  createDirectory() { throw vscode.FileSystemError.NoPermissions("A paper is one file"); }
  async readFile(uri) {
    const id = this.id(uri), text = await (await this.call(`/api/papers/${id}`)).text();
    this.cache.set(id, { text, mtime: Date.now() });
    return enc.encode(text);
  }
  async writeFile(uri, content) {
    const id = this.id(uri), text = dec.decode(content);
    await this.call(`/api/papers/${id}/source`, { method: "PUT", body: text });
    this.cache.set(id, { text, mtime: Date.now() }); // the server re-serializes; the next poll shows the canonical form
  }
  delete() { throw vscode.FileSystemError.NoPermissions("Delete papers in Writ"); }
  rename() { throw vscode.FileSystemError.NoPermissions("Rename papers in Writ"); }
}

function activate(ctx) {
  ctx.subscriptions.push(vscode.workspace.registerFileSystemProvider("writ", new WritFs(ctx), { isCaseSensitive: true }));
  ctx.subscriptions.push(vscode.commands.registerCommand("writ.open", async () => {
    if (!(await ctx.secrets.get(KEY))) {
      const code = await vscode.window.showInputBox({ prompt: "Your Writ editor key (Papers page, account menu, “Key for VS Code”; stored in the system keychain)", password: true, ignoreFocusOut: true });
      if (!code) return;
      await ctx.secrets.store(KEY, code.trim());
    }
    const paper = await vscode.window.showInputBox({ prompt: "Paper id (the last part of its address in Writ)", ignoreFocusOut: true });
    if (!paper || !/^[\w-]{1,64}$/.test(paper.trim())) return;
    await vscode.window.showTextDocument(vscode.Uri.parse(`writ:/${paper.trim()}.html`));
  }));
}
module.exports = { activate, deactivate() {} };
