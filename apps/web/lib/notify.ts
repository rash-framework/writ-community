// One place for user-facing messages. Any code (editor plugins, fetch handlers) calls notify(); <Toasts /> shows it.
export type Notice = { id: number; text: string; kind: "error" | "info" };
type Listener = (n: Notice) => void;
const listeners = new Set<Listener>();
let seq = 0;

export const subscribe = (f: Listener) => { listeners.add(f); return () => { listeners.delete(f); }; };

/** Show a message. With no <Toasts /> mounted (tests, server render) it goes to the console instead of vanishing. */
export function notify(text: string, kind: Notice["kind"] = "error") {
  if (!listeners.size) return void console[kind === "error" ? "warn" : "info"](text);
  const n = { id: ++seq, text, kind };
  listeners.forEach((f) => f(n));
}
