// Browser: the real DOM. Server: call setDOM(linkedom's parseHTML(...)) once at startup.
export let win: { DOMParser: typeof DOMParser; document: Document } = globalThis as any;
export const setDOM = (w: { DOMParser: any; document: any }) => { win = w; };
