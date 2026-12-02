"use client";
// The agent sidebar: talk to a model about the paper, and see the agents connected to it.
// Chats are yours alone: kept in this browser (per paper), never saved in the paper or sent to your co-authors (nor to Writ, except to a model the server runs). Your API key is kept in memory only and is used from this
// browser, so nobody else on the paper can use it. When the model changes the section, the change arrives as a suggestion in your name ("(via you)"), for people to accept or reject.
import { useEffect, useRef, useState } from "react";
import type { EditorView } from "prosemirror-view";
import { serializeRASH, toHTML } from "@writeditor/rash";
import { API_URL, editAs, replaceSection, sectionDepth } from "@/lib/editor";
import { ask, askServer, splitReply, DEFAULTS, type Msg, type Provider, type Settings } from "@/lib/agent";
import Panel from "@/components/Panel";

type Chat = Msg & { at: number; model?: string; note?: string };
type Change = { actor: string; kind: string; to: number; edits: number };
const SETTINGS = "writeditor:chat-settings", chatKey = (paper: string) => `writeditor:chat:${paper}`;
const mem: Partial<Record<Provider, string>> = {}; // API keys: module memory only, gone on reload, never written to storage
const read = <T,>(k: string, fallback: T): T => { try { return JSON.parse(localStorage.getItem(k) ?? "") as T; } catch { return fallback; } };
const write = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };

export default function ChatPanel({ paper, name, access, view, canEdit, changes }: { paper: string; name: string; access: string; view: EditorView | null; canEdit: boolean; changes: Change[] }) {
  const [s, setS] = useState<Settings>(DEFAULTS.anthropic);
  const [key, setKey] = useState("");
  const [chat, setChat] = useState<Chat[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [cmd, setCmd] = useState("");
  const [models, setModels] = useState<{ id: string; label: string }[]>([]); // models the Writ server runs (extensions add them)
  const stop = useRef<AbortController | null>(null), end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    try { localStorage.removeItem("writeditor:key"); } catch { /* */ } // earlier versions kept the API key here
    setS(read(SETTINGS, DEFAULTS.anthropic)); setChat(read(chatKey(paper), [])); setKey(mem[read<Settings>(SETTINGS, DEFAULTS.anthropic).provider] ?? "");
  }, [paper]);
  useEffect(() => {
    void fetch(`${API_URL}/api/models`, { headers: { "X-Writ-Session": access } }).then((r) => r.json()).then((list: { id: string; label: string }[]) => {
      setModels(list);
      // a server model chosen earlier but no longer offered to this person (or not on this server): back to the default
      setS((cur) => cur.provider === "server" && !list.some((m) => m.id === cur.model) ? DEFAULTS.anthropic : cur);
    }).catch(() => {});
  }, [access, paper]); // after the paper's settings are read, so a stale choice is caught on every paper
  useEffect(() => end.current?.scrollIntoView({ block: "end" }), [chat, busy]);
  const pick = (v: string) => { const [provider, model] = v.split(":") as [Provider, string?]; const n = { ...DEFAULTS[provider], ...(model && { model }) }; setS(n); write(SETTINGS, n); setKey(mem[provider] ?? ""); };
  const edit = (p: Partial<Settings>) => { const n = { ...s, ...p }; setS(n); write(SETTINGS, n); };
  const save = (c: Chat[]) => { const keep = c.slice(-60); setChat(keep); write(chatKey(paper), keep); };

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!view || !text.trim() || busy) return;
    const server = s.provider === "server";
    if (!server && !key.trim()) return setErr("Paste your API key first.");
    const { $from } = view.state.selection, d = sectionDepth($from), section = d ? $from.node(d) : null;
    const mine: Chat = { role: "user", text: text.trim(), at: Date.now() }, before = chat;
    save([...before, mine]); setText(""); setErr(""); setBusy(true);
    stop.current = new AbortController();
    try {
      const turns = before.map(({ role, text }) => ({ role, text })), at = { section: section ? toHTML(section) : "", instruction: mine.text };
      const { raw, model } = server ? await askServer(paper, s.model, access, turns, at, stop.current.signal)
        : await ask(s, key.trim(), turns, { ...at, paper: serializeRASH(view.state.doc) }, stop.current.signal);
      const { say, html } = splitReply(raw);
      let note = "";
      if (html && section && canEdit) {
        await editAs(paper, `AI (${model}, via ${name})`, access, replaceSection(section.attrs.id ?? section.firstChild!.textContent, html));
        note = `Suggested changes to “${section.firstChild!.textContent}”: accept or reject them in Comments.`;
      } else if (html) note = section ? "You can read this paper but not change it, so the suggested change was not applied." : "Put the cursor inside a section to apply a change.";
      save([...before, mine, { role: "assistant", text: say || "Done.", at: Date.now(), model, note }]);
    } catch (x) { setErr((x as Error).name === "AbortError" ? "Stopped." : (x as Error).message); save(before.concat(mine)); }
    finally { setBusy(false); stop.current = null; }
  };
  const connect = async () => {
    const r = await fetch(`${API_URL}/api/papers/${paper}/key`, { method: "POST", headers: { "X-Writ-Session": access } }).catch(() => null);
    if (!r?.ok) return setErr(r ? await r.text() : "Can't reach the server.");
    setCmd(`claude mcp add --transport http writ ${API_URL}/mcp/${paper} \\\n  --header "Authorization: Bearer ${await r.text()}"`);
  };
  const agents = [...changes.filter((c) => c.kind === "agent").reduce((m, c) => m.set(c.actor, { at: Math.max(m.get(c.actor)?.at ?? 0, c.to), n: (m.get(c.actor)?.n ?? 0) + c.edits }), new Map<string, { at: number; n: number }>())];

  return (
    <Panel>
      <div className="flex flex-col gap-2 border-b border-line pb-3">
        <label className="flex flex-col gap-1 text-xs font-medium">Model
          <select value={s.provider === "server" ? `server:${s.model}` : s.provider} onChange={(e) => pick(e.target.value)} className="rounded-md border border-line bg-bg p-1.5 text-sm font-normal">
            <option value="anthropic">Anthropic (your key)</option>
            <option value="openai">OpenAI-compatible (your key)</option>
            {models.map((m) => <option key={m.id} value={`server:${m.id}`}>{m.label}</option>)}
          </select>
        </label>
        {s.provider === "server" ? <p className="text-[11px] text-muted">This model runs on the Writ server: the paper and this chat are sent to it. The chat history stays in this browser. Changes to the text arrive as suggestions in your name.</p> : <>
        {s.provider === "openai" && <input aria-label="API address" value={s.baseUrl} onChange={(e) => edit({ baseUrl: e.target.value })} placeholder="https://api.openai.com/v1" className="rounded-md border border-line bg-bg p-1.5 text-sm" />}
        <input aria-label="Model name" value={s.model} onChange={(e) => edit({ model: e.target.value })} placeholder="model name" className="rounded-md border border-line bg-bg p-1.5 text-sm" />
        <input type="password" autoComplete="off" aria-label="API key" placeholder="API key" value={key} onChange={(e) => { setKey(e.target.value); mem[s.provider] = e.target.value; }} className="rounded-md border border-line bg-bg p-1.5 text-sm" />
        <p className="text-[11px] text-muted">Your key and chats stay in this browser: the key is not saved (gone when you reload), chats are not shared with the paper or its co-authors, and nobody else can use your key. Changes to the text arrive as suggestions in your name.</p></>}
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-auto py-2" aria-live="polite">
        {!chat.length && <p className="text-sm text-muted">Ask about the paper, or tell the AI what to change in the section your cursor is in.</p>}
        {chat.map((m, i) => (
          <div key={i} className={`max-w-[92%] whitespace-pre-wrap rounded-lg px-3 py-2 text-sm ${m.role === "user" ? "self-end bg-accent-soft" : "self-start border border-line bg-bg"}`}>
            {m.text}{m.note && <p className="mt-1 text-xs text-muted">{m.note}</p>}{m.model && <p className="mt-1 text-[10px] text-muted">{m.model}</p>}
          </div>))}
        {busy && <p className="text-sm text-muted">Thinking… <button type="button" onClick={() => stop.current?.abort()} className="text-accent hover:underline">Stop</button></p>}
        <div ref={end} />
      </div>
      <form onSubmit={send} className="flex flex-col gap-2">
        <textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) send(e); }} placeholder="Tighten this section…  (Ctrl+Enter to send)" className="resize-y rounded-md border border-line bg-bg p-2 text-sm" />
        <div className="flex items-center gap-2">
          <button disabled={busy || !text.trim()} className="rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-white hover:brightness-110 disabled:opacity-50">Send</button>
          {!!chat.length && <button type="button" onClick={() => { if (confirm("Clear this chat?")) save([]); }} className="text-xs text-muted hover:text-ink">Clear chat</button>}
        </div>
        {err && <p role="alert" className="text-sm text-danger">{err}</p>}
      </form>
      <div className="mt-2 border-t border-line pt-3">
        <h3 className="text-sm font-medium">Agents on this paper</h3>
        {agents.length ? <ul className="mt-1 text-xs text-muted">{agents.map(([who, a]) => <li key={who}>🤖 <span className="text-ink">{who}</span>: {a.n} edit{a.n === 1 ? "" : "s"}, last {new Date(a.at).toLocaleString()}</li>)}</ul>
          : <p className="mt-1 text-xs text-muted">None yet. Their suggestions and comments appear in Comments.</p>}
        <p className="mt-2 text-xs text-muted">Connect Claude Code or another MCP client to this paper only, with your role. It can suggest and comment, and a person decides. Its conversation stays in its own client.</p>
        {cmd ? <pre className="mt-2 overflow-x-auto rounded-md bg-bg p-2 font-mono text-[11px] leading-relaxed">{cmd}</pre>
          : <button type="button" onClick={connect} className="mt-2 rounded-md border border-line px-3 py-1.5 text-sm hover:bg-accent-soft">Create a key for this paper</button>}
      </div>
    </Panel>
  );
}
