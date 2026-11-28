// A thin bar above the page that says what your typing does: nothing in Editing, "proposed, not applied" in Suggesting.
export default function ModeBar({ suggesting, edit, comment, onBack }: { suggesting: boolean; edit: boolean; comment: boolean; onBack: () => void }) {
  if (!edit && comment) return <div role="status" className="no-print mx-auto mb-3 max-w-[1000px] rounded-lg border border-accent/30 bg-accent-soft px-4 py-1.5 text-sm text-accent">Commenting: you can comment and suggest, the owner decides what is applied</div>;
  if (!edit || !suggesting) return null;
  return (
    <div role="status" className="no-print mx-auto mb-3 flex max-w-[1000px] items-center gap-3 rounded-lg border border-accent/30 bg-accent-soft px-4 py-1.5 text-sm text-accent">
      <span className="flex-1">Suggesting — your changes are proposed, not applied</span>
      <button type="button" onClick={onBack} className="rounded-md border border-accent/40 px-2.5 py-0.5 font-medium hover:bg-surface">Back to Editing</button>
    </div>
  );
}
