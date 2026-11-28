import { notFound, redirect } from "next/navigation";
import Workspace from "@/components/Workspace";
import { session } from "@/lib/auth";
import { myPapers } from "@/lib/papers";
import { PAPER_ID } from "@writeditor/rash";

export default async function EditorPage({ params }: { params: Promise<{ paper: string }> }) {
  const access = await session();
  const me = access ? await myPapers(access) : null;
  if (!access || !me) redirect("/#login"); // a cookie the server rejects counts as logged out
  const { paper } = await params;
  if (!new RegExp(`^${PAPER_ID}$`).test(paper)) notFound(); // the same id rule as the server
  return <Workspace paper={paper} access={access} user={me.name} />;
}

export const metadata = { title: "Editor · Writ" };
