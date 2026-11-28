import { API } from "./auth";

export type PaperRow = { id: string; title: string; updated_at: number; actor: string; authors: string[]; contributors: string[]; edits: number; tags: string[]; archived: boolean; shared: boolean; sharing: boolean };

/** Who is signed in, their papers and the paper cap (0 = none), from the server. Server-side only. */
export async function myPapers(token: string): Promise<{ name: string; max: number; papers: PaperRow[] } | null> {
  const r = await fetch(`${API}/api/papers`, { headers: { "x-writ-session": token }, cache: "no-store" }).catch(() => null);
  if (r?.status === 401) return null; // the server doesn't accept this login (expired, removed, forged cookie)
  if (!r?.ok) return { name: "", max: 0, papers: [] };
  const d = await r.json();
  // A server that predates a field (not restarted yet) must not crash the page.
  return { name: "", ...d, papers: d.papers.map((p: Partial<PaperRow>) => ({ authors: [], contributors: [], edits: 0, tags: [], shared: false, sharing: false, ...p })) };
}
