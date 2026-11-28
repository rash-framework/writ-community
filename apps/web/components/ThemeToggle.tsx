"use client";
import { useEffect, useState } from "react";

type Mode = "system" | "light" | "dark";
const NEXT: Record<Mode, Mode> = { system: "light", light: "dark", dark: "system" };
// Lucide icons (ISC licence): currentColor strokes, so they take the button's text colour.
const ICON: Record<Mode, React.ReactNode> = {
  system: <><rect width="20" height="14" x="2" y="3" rx="2" /><line x1="8" x2="16" y1="21" y2="21" /><line x1="12" x2="12" y1="17" y2="21" /></>,
  light: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2m-7.07-2.93 1.41-1.41m11.32-11.32 1.41-1.41M2 12h2m16 0h2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41" /></>,
  dark: <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />,
};

/** Light (iA Writer), dark (Zed) or follow the system. The inline script in layout.tsx applies the saved choice before first paint. */
export default function ThemeToggle({ className = "" }: { className?: string }) {
  const [mode, setMode] = useState<Mode>("system");
  useEffect(() => { try { const m = localStorage.getItem("writ-theme"); if (m === "light" || m === "dark") setMode(m); } catch { /* storage blocked: follows the system */ } }, []);
  const pick = () => {
    const m = NEXT[mode];
    setMode(m);
    if (m === "system") document.documentElement.removeAttribute("data-theme"); else document.documentElement.dataset.theme = m;
    try { m === "system" ? localStorage.removeItem("writ-theme") : localStorage.setItem("writ-theme", m); } catch { /* ignore */ }
  };
  return (
    <button type="button" onClick={pick} aria-label={`Theme: ${mode}. Switch to ${NEXT[mode]}`} title={`Theme: ${mode} (click for ${NEXT[mode]})`} className={`grid size-8 shrink-0 place-items-center rounded-md border border-line text-muted hover:bg-accent-soft hover:text-ink ${className}`}>
      <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="size-3.5">{ICON[mode]}</svg>
    </button>
  );
}
