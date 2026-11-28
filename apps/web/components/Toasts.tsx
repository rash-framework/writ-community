"use client";
import { useEffect, useState } from "react";
import { notify, subscribe, type Notice } from "@/lib/notify";

const SHOW_MS = 6000;

/** Mount once (root layout). Shows notify() messages and reports uncaught errors, so nothing fails silently. */
export default function Toasts() {
  const [list, setList] = useState<Notice[]>([]);
  const drop = (id: number) => setList((l) => l.filter((n) => n.id !== id));
  useEffect(() => {
    const off = subscribe((n) => { setList((l) => [...l.slice(-3), n]); setTimeout(() => drop(n.id), SHOW_MS); });
    const crash = () => notify("Something went wrong. If it keeps happening, reload the page.");
    window.addEventListener("error", crash); window.addEventListener("unhandledrejection", crash);
    return () => { off(); window.removeEventListener("error", crash); window.removeEventListener("unhandledrejection", crash); };
  }, []);
  return (
    <div className="no-print pointer-events-none fixed inset-x-0 bottom-4 z-50 flex flex-col items-center gap-2 px-4">
      {list.map((n) => (
        <div key={n.id} role={n.kind === "error" ? "alert" : "status"}
          className={`pointer-events-auto flex max-w-md items-start gap-3 rounded-lg border bg-surface px-4 py-2.5 text-sm shadow-lg ${n.kind === "error" ? "border-danger/40 text-danger" : "border-line text-ink"}`}>
          <span>{n.text}</span>
          <button aria-label="Dismiss" onClick={() => drop(n.id)} className="text-muted hover:text-ink">×</button>
        </div>
      ))}
    </div>
  );
}
