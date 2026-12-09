import Papers from "@/components/Papers";
import { API, session } from "@/lib/auth";
import { myPapers } from "@/lib/papers";

export const dynamic = "force-dynamic";

/** Your papers once signed in, else the sign-in form. */
export default async function Home({ searchParams }: { searchParams: Promise<{ login?: string; paper?: string }> }) {
  const { login, paper } = await searchParams;
  const token = await session();
  const mine = token ? await myPapers(token) : null;
  if (token && mine) return <Papers code={token} {...mine} notice={paper === "missing" ? "That paper does not exist or is not shared with you." : ""} />;
  const dev = process.env.NODE_ENV === "development";
  // the other services to sign in with, from the server (none in dev, where any name signs in)
  const providers: { id: string; label: string }[] = await fetch(`${API}/api/login`, { cache: "no-store" }).then((r) => r.ok ? r.json() : []).catch(() => []);
  return (
    <main id="login" className="grid min-h-dvh place-items-center bg-bg px-4 text-ink">
      <form action="/login" method="post" className="w-full max-w-sm space-y-3">
        <h1 className="font-display text-2xl font-bold">Writ</h1>
        {login === "invalid" && <p role="alert" className="rounded-md bg-danger/10 px-3 py-2 text-sm text-danger">Wrong username or password.</p>}
        {login === "expired" && <p role="alert" className="rounded-md bg-danger/10 px-3 py-2 text-sm text-danger">Your session ended. Sign in again.</p>}
        {login === "locked" && <p role="alert" className="rounded-md bg-danger/10 px-3 py-2 text-sm text-danger">Too many attempts. Try again in 15 minutes.</p>}
        {login === "denied" && <p role="alert" className="rounded-md bg-danger/10 px-3 py-2 text-sm text-danger">This account has no access here.</p>}
        {login === "failed" && <p role="alert" className="rounded-md bg-danger/10 px-3 py-2 text-sm text-danger">Sign-in failed. Try again.</p>}
        <label htmlFor="email" className="block text-sm text-muted">{dev ? "Dev: any name signs in, no password (e.g. alice or bob)" : "Your email (or username) and password"}</label>
        <input id="email" name="email" type="text" required autoComplete="username" className="h-10 w-full rounded-md border border-line bg-surface px-3" />
        <div className="flex gap-2">
          <input name="password" type="password" required={!dev} aria-label="Password" autoComplete="current-password" className="h-10 min-w-0 flex-1 rounded-md border border-line bg-surface px-3" />
          <button className="h-10 rounded-md bg-accent px-4 font-semibold text-white">Sign in</button>
        </div>
        {providers.map((p) => <a key={p.id} href={`/login/${p.id}`} className="flex h-10 items-center justify-center rounded-md border border-line bg-surface font-semibold">Sign in with {p.label}</a>)}
      </form>
    </main>
  );
}
