"use client";

export default function Error({ reset }: { error: Error; reset: () => void }) {
  return (
    <main className="grid min-h-dvh place-items-center bg-bg px-4 text-ink">
      <div role="alert" className="space-y-4 text-center">
        <p>Something went wrong.</p>
        <button onClick={() => { reset(); location.reload(); }} className="h-10 rounded-md bg-accent px-4 font-semibold text-white">Reload</button>
      </div>
    </main>
  );
}
