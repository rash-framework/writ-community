"use client";
// The review in progress: who changed what, which change you are on (3/3), previous and next, and what to do with them. Shown at the top of the History tab, or inside the History row you opened.
import type { EditorView } from "prosemirror-view";
import { acceptReview, changeCount, type Review } from "@/lib/editor";
import Btn from "@/components/Btn";

export default function ReviewControls({ review, view, at, n, go, inRow, onRestore, onDone }: {
  review: Review; view: EditorView; at: number; n: number; go: (i: number) => void; inRow: boolean; onRestore: () => void; onDone: () => void;
}) {
  return (
    <div className={inRow ? "border-t border-line bg-bg px-3 py-2 text-sm" : "rounded-lg border border-line bg-bg p-3 text-sm"}>
      <p className="font-medium">{review.version ? `${review.actor}: ` : <>{review.agent ? "🤖 " : ""}{review.actor} edited </>}{changeCount(review)}</p>
      <div className="mt-2 flex items-center gap-1.5">
        <Btn aria-label="Previous change" title="Previous change" onClick={() => go(at - 1)} className="border border-line">←</Btn>
        <span className="min-w-10 text-center text-xs tabular-nums text-muted" aria-live="polite" aria-label={`Change ${at + 1} of ${n}`}>{at + 1}/{n}</span>
        <Btn aria-label="Next change" title="Next change" onClick={() => go(at + 1)} className="border border-line">→</Btn>
        <div className="flex-1" />
        {/* A History row only shows a change: nothing to undo there. */}
        {review.agent && !inRow && <Btn onClick={onRestore} title={review.version ? "Put the paper back as it was at that point. Ctrl+Z undoes it." : undefined} className="border border-red-300 text-red-700">{review.revert ?? "Reject all"}</Btn>}
        <Btn onClick={() => { view.dispatch(acceptReview(view.state)); view.focus(); onDone(); }} className="bg-brand-purple font-medium text-white hover:!bg-brand-violet">{review.version ? "Close" : review.agent ? "Accept all" : "Dismiss"}</Btn>
      </div>
    </div>
  );
}
