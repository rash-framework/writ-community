import type { ReactNode } from "react";

/** The scrolling body of a side panel. */
/** `fixed`: the panel itself stays put; the parts that should scroll bring their own scrollbar (see `Scroll`). */
export default function Panel({ children, fixed }: { children: ReactNode; fixed?: boolean }) {
  return <div className={`flex min-h-0 flex-1 flex-col gap-2 p-3 ${fixed ? "overflow-hidden" : "overflow-auto"}`}>{children}</div>;
}

export const Scroll = ({ children }: { children: ReactNode }) => <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-auto">{children}</div>;
