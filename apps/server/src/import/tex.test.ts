import { test } from "node:test";
import assert from "node:assert/strict";
import { parseHTML } from "linkedom";
import { setDOM, parseRASH, byline, paperMeta, rashProblems, serializeRASH } from "@writeditor/rash";
import { latexToRash, type Files } from "./tex.ts";

setDOM(parseHTML("<!doctype html><html><body></body></html>"));
const files = (o: Record<string, string>): Files => new Map(Object.entries(o).map(([k, v]) => [k, Buffer.from(v)]));

test("a LaTeX project becomes a valid RASH paper: header, sections, math, figures, tables, citations", () => {
  const png = Buffer.from("fakepng");
  const f = files({
    "p/main.tex": String.raw`\documentclass{article}
\newcommand{\ie}{i.e.}
\title{On \emph{Things}}
\author[1]{Ann A}\author*[2]{Bo B}
\address[1]{Uni One}\address[2]{Uni Two}
\corresp{\email{bo@x.org}}
\begin{document}
\abstract{Short \% text.}
\keywords{one; two}
\section{Intro}\label{s:intro}
Hello \textbf{world}, @@quoted'' and $E=mc^2$ \ie{} caf\'e. See Section~\ref{s:intro}, Figure~\ref{f}, Table~\ref{t} and \eqref{e}.
Cited \citep{a04}, \citet{a04} and \cite{b05}.
\begin{itemize}\item one \item two \begin{enumerate}\item nested\end{enumerate}\end{itemize}
\begin{equation}\label{e} x^2 \end{equation}
\begin{figure}\includegraphics[width=0.5\linewidth]{i.png}\caption{A pic}\label{f}\end{figure}
\begin{table}\caption{Tab}\label{t}\begin{tabular}{ll}\toprule H1 & H2\\ \midrule a & b\\ \bottomrule\end{tabular}\end{table}
\subsection{Deep}Text\footnote{a note}.
\input{extra}
\begin{thebibliography}{9}
\bibitem[Ann(2004)]{a04} Ann. 2004. \textit{Title}.
\bibitem{b05} Bo. 2005. Other.
\end{thebibliography}
\end{document}`.replace(/@@/g, "``"),
    "p/extra.tex": "\\section{Extra}Included text.",
  });
  f.set("p/i.png", png);
  const html = latexToRash(f, "Me");
  const doc = parseRASH(html);
  assert.deepEqual(rashProblems(doc), []);
  const { authors, affiliations } = byline(doc);
  assert.deepEqual(authors.map((a) => [a.name, a.email, a.corresponding, a.refs]), [["Ann A", "", false, [1]], ["Bo B", "bo@x.org", true, [2]]]);
  assert.deepEqual(affiliations, ["Uni One", "Uni Two"]);
  assert.deepEqual(paperMeta(doc).keywords, ["one", "two"]);
  const out = serializeRASH(doc);
  assert.match(out, /<title>On Things<\/title>/);
  assert.match(out, /role="doc-abstract"/);
  assert.match(out, /Short % text/);
  assert.match(out, /<strong>world<\/strong>, “quoted” and <span role="math">E=mc\^2<\/span> i\.e\. café/);
  for (const id of ["s:intro".replace(":", "_"), "f", "t", "e"]) assert.match(out, new RegExp(`href="#${id}"`), id);
  assert.match(out, /Section&#160;1<\/a>/);
  assert.match(out, /Figure&#160;1<\/a>/);
  assert.match(out, /\(<a href="#a04">Ann, 2004<\/a>\)/);
  assert.match(out, /<a href="#a04">Ann \(2004\)<\/a>/);
  assert.match(out, /\[<a href="#b05">2<\/a>\]/); // no label: numbered
  assert.match(out, /<p id="e" role="math">x\^2<\/p>/);
  assert.match(out, /width:50%/);
  assert.match(out, /alt="A pic" src="data:image\/png;base64,ZmFrZXBuZw=="/);
  assert.match(out.replace(/\s+/g, ""), /<th>H1<\/th><th>H2<\/th><\/tr><tr><td>a<\/td><td>b<\/td>/);
  assert.match(out.replace(/\s+/g, ""), /<li><p>nested<\/p><\/li>/);
  assert.match(out, /Included text/);
  assert.match(out, /Text \(a note\)\./);
  assert.equal(out.match(/doc-biblioentry/g)?.length, 2);
});

test("a project without a main .tex file is refused", () => {
  assert.throws(() => latexToRash(files({ "a.tex": "\\section{x}" }), "Me"), /No \.tex/);
});

test("macro and \\input bombs are refused instead of expanding for minutes or gigabytes", () => {
  const ab = "abcdefghijklmnopqrstuvwxyz";
  const macros = Array.from({ length: 25 }, (_, i) => `\\newcommand{\\a${ab[i]}}{\\a${ab[i + 1]}\\a${ab[i + 1]}}`).join("");
  assert.throws(() => latexToRash(files({ "m.tex": `\\documentclass{article}${macros}\\newcommand{\\az}{xxxxxxxx}\\begin{document}\\aa\\end{document}` }), "Me"), /too large/);
  assert.throws(() => latexToRash(files({ "m.tex": "\\begin{document}\\input{a}\\end{document}", "a.tex": "\\input{a}".repeat(12) }), "Me"), /too large/);
});

test("journal-class sections keep their meaning: ids for the statements, which are siblings, and for the text before the first heading", () => {
  const f = files({ "p/main.tex": String.raw`\documentclass{journal}
\title{T}\begin{document}\begin{Frontmatter}\abstract{A.}\end{Frontmatter}
\noindent Lead-in text.
\section*{Plain Language Summary}
Plain.
\section{Intro}
Hi.
\subsubsection{One}x \subsubsection{Two}y
\section{Conclusion}
End.
\begin{Backmatter}
\paragraph{Funding statement}Money.
\paragraph{Author~contribution}Work.
\paragraph{Competing interests}None.
\end{Backmatter}
\end{document}` });
  const body = parseHTML(latexToRash(f, "Me")).document.body;
  const tops = [...body.children].map((s) => `${s.getAttribute("id") ?? ""}:${s.querySelector("h1")?.textContent?.replace("\u00a0", " ")}`);
  assert.deepEqual(tops, [":Abstract", "front-matter:Front matter", "plain-language-summary:Plain Language Summary", ":Intro", ":Conclusion", "funding:Funding statement", "author-contribution:Author contribution", "competing-interests:Competing interests"].map((x) => x.replace(" ", " ")));
  assert.equal(body.querySelectorAll(":scope > section")[3].querySelectorAll(":scope > section").length, 2, "two subsubsections in a row are siblings");
});
