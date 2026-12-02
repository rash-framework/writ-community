"use client";
import { useEffect, useState } from "react";
import { API_URL } from "@/lib/urls";

type Member = { id: string; name: string; role?: string };
type Person = { provider: string; handle: string; name: string }; // signed in through another service (Discord, ...)

/** Who can open a paper: add people by email or by their handle on a service they signed in with (a list of them), remove them. Used from the papers list and the editor header. */
export default function SharePaper({ paper, title, code, name, onClose, onChange }: { paper: string; title: string; code: string; name: string; onClose: () => void; onChange?: (sharing: boolean) => void }) {
  const [members, setMembers] = useState<Member[]>([]);
  const [who, setWho] = useState("");
  const [people, setPeople] = useState<Person[]>([]);
  const [listOpen, setListOpen] = useState(true); // the input has focus when the dialog opens
  const [role, setRole] = useState("editor");
  const [err, setErr] = useState("");
  const call = (path: string, method: string, body?: object) =>
    fetch(`${API_URL}/api/papers/${paper}/members${path}`, { method, headers: { "X-Writ-Session": code, ...(body && { "Content-Type": "application/json" }) }, body: body && JSON.stringify(body) }).catch(() => null);
  const fail = async (r: Response | null) => setErr(r ? await r.text() : "Can't reach the server.");
  const load = async () => {
    const r = await call("", "GET");
    if (!r?.ok) return fail(r);
    const m: Member[] = await r.json();
    setMembers(m); setErr(""); onChange?.(m.length > 0);
  };
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void fetch(`${API_URL}/api/people`, { headers: { "X-Writ-Session": code } }).then((r) => r.ok ? r.json() : []).then(setPeople).catch(() => {}); }, [code]);
  const q = who.trim().replace(/^@/, "").toLowerCase();
  const offered = people.filter((p) => p.handle.toLowerCase().includes(q) || p.name.toLowerCase().includes(q));
  const add = async () => {
    if (!who.trim()) return;
    const r = await call("", "POST", { user: who.trim(), role });
    if (r?.ok) { setWho(""); void load(); } else void fail(r);
  };
  const remove = async (m: Member) => {
    if (!confirm(`Remove ${m.name || "this person"} from "${title || "Untitled paper"}"? They lose access straight away.`)) return;
    const r = await call(`/${m.id}`, "DELETE");
    if (r?.ok) void load(); else void fail(r);
  };
  return (
    <div className="fixed inset-0 z-30 grid place-items-center bg-black/30 px-4" onClick={onClose} onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <div role="dialog" aria-modal="true" aria-label="Share paper" onClick={(e) => e.stopPropagation()} className="w-full max-w-md space-y-4 rounded-lg border border-line bg-surface p-5 text-ink shadow-xl">
        <h2 className="font-display text-lg font-bold">Paper with:</h2>
        <form onSubmit={(e) => { e.preventDefault(); void add(); }} className="flex gap-2">
          <div className="relative min-w-0 flex-1">
            <input value={who} onChange={(e) => { setWho(e.target.value); setListOpen(true); }} onFocus={() => setListOpen(true)} onBlur={() => setListOpen(false)} type="text" placeholder={people.length ? "Add by email or name" : "Add by email"} aria-label={people.length ? "Email or name" : "Email"} autoComplete="off" autoFocus className="h-9 w-full rounded-md border border-line bg-bg px-2 text-sm" />
            {listOpen && offered.length > 0 && (
              <ul role="listbox" aria-label="People" className="absolute inset-x-0 top-full z-10 mt-1 max-h-56 overflow-y-auto rounded-md border border-line bg-surface py-1 text-sm shadow-lg">
                {offered.map((p) => (
                  <li key={`${p.provider}:${p.handle}`} role="option" aria-selected={false} onMouseDown={(e) => e.preventDefault()} onClick={() => { setWho(`@${p.handle}`); setListOpen(false); }} className="cursor-pointer truncate px-2 py-1.5 hover:bg-accent-soft">{p.name} <span className="text-muted">@{p.handle} · {p.provider}</span></li>
                ))}
              </ul>
            )}
          </div>
          <select value={role} onChange={(e) => setRole(e.target.value)} aria-label="Role" className="h-9 rounded-md border border-line bg-bg px-1 text-sm"><option value="editor">Editor</option><option value="viewer">Viewer</option></select>
          <button className="h-9 rounded-md bg-accent px-3 text-sm font-semibold text-white">Add</button>
        </form>
        {err && <p role="alert" className="text-sm text-danger">{err}</p>}
        <div>
          <p className="mb-1 text-sm font-semibold">People with access</p>
          <ul className="divide-y divide-line text-sm">
            <li className="py-2">{name} <span className="text-muted">(you, owner)</span></li>
            {members.map((m) => (
              <li key={m.id} className="flex items-center justify-between py-2"><span>{m.name || "Unnamed"} <span className="text-muted">({m.role ?? "editor"})</span></span><button onClick={() => void remove(m)} className="text-xs text-danger hover:underline">Remove</button></li>
            ))}
          </ul>
          {!members.length && <p className="text-sm text-muted">No one has joined yet.</p>}
        </div>
        <div className="text-right text-sm"><button onClick={onClose} className="text-muted hover:text-ink">Close</button></div>
      </div>
    </div>
  );
}
