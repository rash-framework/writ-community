import { notify } from "./notify.ts";

export const COMPARE_MSG = "Close the comparison to comment or suggest";
/** While a comparison is open, commenting and suggesting are off: say so instead of doing nothing. Returns true when blocked. */
export const blockedByCompare = (comparing: boolean, say: (text: string, kind: "info") => void = notify) => { if (comparing) say(COMPARE_MSG, "info"); return comparing; };
