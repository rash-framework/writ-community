import type { Metadata } from "next";
import { headers } from "next/headers";
import { Inter, Montserrat, Source_Serif_4, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import Toasts from "@/components/Toasts";
import { API_URL, COLLAB_URL } from "@/lib/urls";
import { doiSourceOrder } from "@/lib/doi-sources";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });
const serif = Source_Serif_4({ subsets: ["latin"], variable: "--font-serif4", style: ["normal", "italic"] });
const mono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-jetbrains" });
const display = Montserrat({ subsets: ["latin"], variable: "--font-montserrat", weight: ["500", "600", "700", "800"] });

export const metadata: Metadata = {
  title: "Writ: write scientific papers in HTML, submit them in LaTeX",
  description: "Writ is an HTML-first WYSIWYG editor for scientific articles, based on RASH. Semantic HTML that machines can read, live collaboration with co-authors and their agents, and export to HTML, PDF and LaTeX.",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const nonce = (await headers()).get("x-nonce") ?? undefined; // set by proxy.ts: our one inline script carries it
  return (
    // data-writ-api / data-writ-collab: where the browser reaches the server, from this server's env (lib/urls.ts); data-writ-doi-sources: lib/doi-sources.ts
    <html lang="en" suppressHydrationWarning data-writ-api={API_URL} data-writ-collab={COLLAB_URL} data-writ-doi-sources={doiSourceOrder().join(",")} className={`${inter.variable} ${serif.variable} ${mono.variable} ${display.variable}`}>
      <head><script nonce={nonce} dangerouslySetInnerHTML={{ __html: 'try{var t=localStorage.getItem("writ-theme");if(t)document.documentElement.dataset.theme=t}catch(e){}' }} /></head>
      <body className="font-sans antialiased">{children}<Toasts /></body>
    </html>
  );
}
