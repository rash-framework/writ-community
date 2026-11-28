// LaTeX project (a folder or a .zip) -> RASH. No Pandoc: a small reader for the LaTeX papers actually use. Commands it does not know keep their argument as plain text.
// shortcut: macros with arguments, \newenvironment, subfigures, \graphicspath, footnotes (inlined in parentheses), column spans and \cref; upgrade when real papers need them.
import { posix } from "node:path";
import { rashShell, BLANK_BODY } from "@writeditor/rash";
import { HttpError } from "../errors.ts";
import { type Files, mainTex } from "./texfiles.ts";
import { E, plain, idOf, close, skip, brace, optArg, cmds, endOf, split, strip } from "./texparse.ts";

export { unzip, readFolder, mainTex, type Files } from "./texfiles.ts";

const MAX_IMAGE = 220_000; // bytes, like docx.ts: bigger images are not stored
const MAX_IMAGES = 4_000_000; // all images of one paper together
const MAX_TEXT = 3_000_000; // characters of LaTeX after \input and macros expand: a few KB of recursion must not become gigabytes
const PLACEHOLDER = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";


type Item = { h?: number; id?: string; html: string; whole?: boolean };
type Bib = { key: string; label?: string; html: string };


const TAG: Record<string, string> = { textbf: "strong", textit: "em", emph: "em", textsl: "em", texttt: "code", underline: "u", sout: "s", textsuperscript: "sup", textsubscript: "sub" };
const SWITCH: Record<string, string> = { bf: "strong", bfseries: "strong", it: "em", itshape: "em", em: "em", sl: "em", slshape: "em", tt: "code", ttfamily: "code" };
const SYM: Record<string, string> = { LaTeX: "LaTeX", TeX: "TeX", BibTeX: "BibTeX", ldots: "…", dots: "…", textellipsis: "…", textcopyright: "©", copyright: "©", S: "§", P: "¶", ss: "ß", ae: "æ", oe: "œ", o: "ø", AA: "Å", aa: "å", l: "ł", textbackslash: "\\", textasciitilde: "~", textunderscore: "_", textbar: "|", quad: " ", qquad: " " };
const ACCENT: Record<string, string> = { "'": "́", "`": "̀", "^": "̂", '"': "̈", "~": "̃", "=": "̄", ".": "̇" };
// Commands whose argument is layout or metadata, never text.
const DROP = new Set("vspace hspace vskip hskip setlength bibliographystyle thispagestyle pagestyle color label footnotemark footnotetext includegraphics hypersetup vadjust title author address affil affiliation corresp citethisarticle authormark received revised accepted date abstract keywords articletype jname jyear jdoi copyrightline email".split(" "));
const REF = /^(ref|eqref|autoref|cref|Cref|pageref|vref)$/;
const CITE = /^(cite|citep|citet|citealp|citealt|citeauthor|citeyear|parencite|textcite|autocite|Cite|Citep|Citet)$/;
const LEAD = /(Figure|Fig\.|Table|Section|Sec\.|Equation|Eq\.|Appendix)[  ]$/;
const DISPLAY: Record<string, string> = { align: "aligned", eqnarray: "aligned", flalign: "aligned", multline: "aligned", gather: "gathered" };


export function latexToRash(files: Files, uploader: string) {
  const main = mainTex(files);
  const dir = posix.dirname(main), keep: string[] = [];
  const find = (name: string, exts: string[]) => { const n = posix.normalize(posix.join(dir, name)); return exts.map((e) => n + e).find((p) => files.has(p)); };
  let budget = MAX_TEXT;
  const tooBig = () => new HttpError(400, "That LaTeX project is too large once its \\input files and macros are expanded");
  const load = (path: string, depth = 0): string => {
    const raw = files.get(path);
    if (raw && (budget -= raw.length) < 0) throw tooBig();
    return !raw || depth > 8 ? "" : strip(raw.toString("utf8"), keep).replace(/\\(?:input|include)\s*\{([^}]*)\}/g, (_, f) => { const p = find(posix.relative(dir, posix.join(posix.dirname(path), f)), [".tex", ""]); return p && /\.tex$/i.test(p) ? load(p, depth + 1) : ""; });
  };
  let all = load(main);
  // Argument-less macros (\newcommand{\ie}{i.e.}, \def\x{..}) are expanded and their definitions removed; the rest stay unknown commands.
  const defs = [...all.matchAll(/\\(?:newcommand|renewcommand|providecommand)\*?\s*\{?\\([a-zA-Z]+)\}?\s*(?=\{)|\\def\\([a-zA-Z]+)\s*(?=\{)/g)].map((m) => {
    const at = m.index + m[0].length;
    return { name: m[1] ?? m[2], body: all.slice(at + 1, close(all, at) - 1), from: m.index, to: close(all, at) };
  });
  for (const d of [...defs].reverse()) all = all.slice(0, d.from) + all.slice(d.to);
  for (const d of defs) { all = all.replace(new RegExp(`\\\\${d.name}(?![a-zA-Z])\\s*`, "g"), () => d.body); if (all.length > MAX_TEXT) throw tooBig(); }
  const bodyStart = all.indexOf("\\begin{document}"), text = all.slice(bodyStart + 16);

  // ---- state
  const labels = new Map<string, { id: string; n: string; kind: string }>(), bib = new Map<string, { id: string; label?: string; n: number }>();
  const count = { figure: 0, table: 0, equation: 0 }, sec = [0, 0, 0];
  let images = 0, items: Item[] = [], appendix = false, abstract = "", keywords: string[] = [];
  const grab = (f: () => void) => { const was = items; items = []; f(); const got = items; items = was; return got; };
  const flat = (l: Item[]) => l.map((i) => i.html).join("");

  // ---- inline
  const SEP = "\u0005", mark = (kind: string, payload: string) => `\u0002${kind}\u0003${payload}\u0004`;
  function inline(s: string): string {
    let out = "";
    const RUN = /[^\\${}~`'\-\s\u0000]+/y, CMD = /\\([a-zA-Z]+)\*?/y, WS = /\s+/y;
    for (let i = 0; i < s.length; ) {
      const c = s[i];
      let m: RegExpExecArray | null;
      if (c === "\\") {
        CMD.lastIndex = i;
        if ((m = CMD.exec(s))) {
          const name = m[1]; i = CMD.lastIndex;
          let a: string | undefined, b: string | undefined;
          if (TAG[name]) { [a, i] = brace(s, i); out += a === undefined ? "" : `<${TAG[name]}>${inline(a)}</${TAG[name]}>`; }
          else if (name === "url") { [a, i] = brace(s, i); out += a && /^https?:/i.test(a) ? `<a href="${E(a)}">${E(a)}</a>` : E(a ?? ""); }
          else if (name === "href") { [a, i] = brace(s, i); [b, i] = brace(s, i); out += a && /^(https?:|mailto:)/i.test(a) ? `<a href="${E(a)}">${inline(b ?? "")}</a>` : inline(b ?? ""); }
          else if (name === "footnote" || name === "thanks") { [a, i] = brace(s, i); out += a ? ` (${inline(a).trim()})` : ""; }
          else if (CITE.test(name)) {
            const opts: string[] = []; let o: string | undefined;
            for (let n = 0; n < 2; n++) { [o, i] = optArg(s, i); if (o !== undefined) opts.push(o); }
            [a, i] = brace(s, i);
            if (a) out += mark("C", [/^(citep|parencite|autocite|citealp)$/i.test(name) ? "citep" : /^cite(author|year)$/i.test(name) ? name.toLowerCase() : "citet", a, opts.length === 2 ? opts[0] : "", opts.length ? opts[opts.length - 1] : ""].join(SEP));
          } else if (REF.test(name)) {
            [a, i] = brace(s, i);
            const lead = LEAD.exec(out);
            if (lead) out = out.slice(0, -lead[0].length);
            for (const l of (a ?? "").split(",")) out += mark("R", [l.trim(), lead ? lead[1] : "", name === "eqref" ? "e" : ""].join(SEP));
          } else if (name === "multirow") { [a, i] = brace(s, i); [a, i] = brace(s, i); [a, i] = brace(s, i); out += inline(a ?? ""); }
          else if (name === "textcolor" || name === "colorbox") { [a, i] = brace(s, i); [a, i] = brace(s, i); out += inline(a ?? ""); }
          else if (SYM[name] !== undefined) out += E(SYM[name]);
          else if (SWITCH[name] || /^(sc|scshape|rm|sf|rmfamily|sffamily|noindent|centering|raggedright|small|footnotesize|large|Large|normalsize)$/.test(name)) { /* a font switch outside a group changes nothing we keep */ }
          else if (DROP.has(name)) { [, i] = optArg(s, i); [, i] = brace(s, i); }
          else { [, i] = optArg(s, i); [a, i] = brace(s, i); out += a ? inline(a) : ""; } // unknown: keep what it wraps
          continue;
        }
        const n = s[i + 1] ?? "";
        if ("&%$#_{}".includes(n)) { out += E(n); i += 2; }
        else if (n === "\\") { out += "<br/>"; i = optArg(s, i + 2)[1]; }
        else if (n === "(" ) { const j = s.indexOf("\\)", i); const e = j < 0 ? s.length : j; out += `<span role="math">${E(s.slice(i + 2, e).trim())}</span>`; i = e + 2; }
        else if (ACCENT[n] && /[a-zA-Z{]/.test(s[i + 2] ?? "")) { const g = s[i + 2] === "{"; out += (s[i + 2 + +g] + ACCENT[n]).normalize("NFC"); i += 3 + 2 * +g; }
        else { out += /[ ,;:!/@]/.test(n) ? " " : ""; i += 2; }
      } else if (c === "$") {
        const dbl = +(s[i + 1] === "$"); let j = i + 1 + dbl; while (j < s.length && s[j] !== "$") j += s[j] === "\\" ? 2 : 1;
        out += `<span role="math">${E(s.slice(i + 1 + dbl, j).trim())}</span>`; i = j + 1 + dbl;
      } else if (c === "{") {
        const j = close(s, i), inner = s.slice(i + 1, j - 1), sw = /^\s*\\([a-z]+)\b\s*/.exec(inner);
        out += sw && SWITCH[sw[1]] ? `<${SWITCH[sw[1]]}>${inline(inner.slice(sw[0].length))}</${SWITCH[sw[1]]}>` : inline(inner); i = j;
      } else if (c === "}") i++;
      else if (c === "~") { out += " "; i++; }
      else if (c === "-") { const d = /^-{1,3}/.exec(s.slice(i, i + 3))![0]; out += d === "---" ? "—" : d === "--" ? "–" : "-"; i += d.length; }
      else if (c === "`") { out += s[i + 1] === "`" ? "“" : "‘"; i += s[i + 1] === "`" ? 2 : 1; }
      else if (c === "'") { out += s[i + 1] === "'" ? "”" : "’"; i += s[i + 1] === "'" ? 2 : 1; }
      else if (c === "\u0000") { const j = s.indexOf("\u0000", i + 1); out += `<code>${E(keep[+s.slice(i + 1, j)] ?? "")}</code>`; i = j + 1; }
      else if ((WS.lastIndex = i, WS.exec(s))) { out += " "; i = WS.lastIndex; }
      else { RUN.lastIndex = i; m = RUN.exec(s); out += E(m![0]); i = RUN.lastIndex; }
    }
    return out;
  }
  const ref = (p: string) => { // \u0002R: label|lead word|e
    const [l, lead, e] = p.split(SEP), t = labels.get(l);
    if (!t) return E(`${lead ? lead + " " : ""}${l}`);
    return `<a href="#${t.id}">${e ? `${lead ? E(lead) + "\u00a0" : ""}(${t.n})` : lead ? `${E(lead)} ${t.n}` : t.kind === "Equation" ? `(${t.n})` : `${t.kind} ${t.n}`}</a>`;
  };
  const cite = (p: string) => { // \u0002C: style|keys|pre|post
    const [style, keys, pre, post] = p.split(SEP), ks = keys.split(",").map((k) => k.trim()).filter(Boolean);
    const link = (k: string) => {
      const b = bib.get(k); if (!b) return E(k);
      const m = b.label && /^(.*?)\s*\(?(\d{4}[a-z]?)\)?$/.exec(b.label);
      const t = style === "citeauthor" ? m?.[1] : style === "citeyear" ? m?.[2] : m ? (style === "citet" ? `${m[1]} (${m[2]})` : `${m[1]}, ${m[2]}`) : String(b.n);
      return `<a href="#${b.id}">${E(t ?? String(b.n))}</a>`;
    };
    const links = ks.map(link), numeric = ks.some((k) => !bib.get(k)?.label), note = (x: string, s = "") => (x ? s + E(x) : "");
    if (style === "citet" && !numeric || style === "citeauthor" || style === "citeyear") return links.join("; ") + note(post, ", ");
    return numeric ? `[${note(pre, "")}${pre ? " " : ""}${links.join(", ")}${note(post, ", ")}]` : `(${pre ? E(pre) + " " : ""}${links.join("; ")}${note(post, ", ")})`;
  };

  // ---- bibliography
  const bibItems = (body: string): Bib[] => {
    const ms = [...body.matchAll(/\\bibitem\s*(?:\[((?:[^\]{}]|\{[^}]*\})*)\])?\s*\{([^}]*)\}/g)];
    return ms.map((m, i) => ({ key: m[2].trim(), label: m[1] === undefined ? undefined : plain(inline(m[1])), html: inline(body.slice(m.index + m[0].length, ms[i + 1]?.index ?? body.length)).trim() }));
  };
  const bibtex = (src: string): Bib[] => {
    const out: Bib[] = [];
    for (const m of src.matchAll(/@(\w+)\s*\{\s*([^,\s]+)\s*,/g)) {
      if (/^(comment|string|preamble)$/i.test(m[1])) continue;
      const end = close(src, m.index + m[0].indexOf("{")), body = src.slice(m.index + m[0].length, end - 1), f: Record<string, string> = {};
      for (let i = 0, r = /(\w+)\s*=\s*/g; ; ) {
        r.lastIndex = i; const k = r.exec(body); if (!k) break;
        const v = skip(body, r.lastIndex); let e = body[v] === "{" ? close(body, v) : body[v] === '"' ? body.indexOf('"', v + 1) + 1 : body.slice(v).search(/[,\s]|$/) + v;
        if (e <= v) e = body.length;
        f[k[1].toLowerCase()] = body.slice(v, e).replace(/^[{"]|[}"]$/g, ""); i = e;
      }
      const names = (f.author ?? f.editor ?? "").split(/\s+and\s+/).filter(Boolean), last = (n: string) => n.includes(",") ? n.split(",")[0].trim() : n.trim().split(/\s+/).pop()!;
      const year = (f.year ?? f.date ?? "").slice(0, 4), vol = [f.volume, f.number && `(${f.number})`].filter(Boolean).join("") + (f.pages ? `: ${f.pages}` : "");
      const label = names.length ? `${names.length > 2 ? last(names[0]) + " et al." : names.map(last).join(" and ")} (${year})` : undefined;
      const html = [names.map((n) => inline(n.includes(",") ? n.split(",").reverse().join(" ") : n).trim()).join(", ") + (year ? ` (${year})` : ""), f.title && inline(f.title), [f.journal ?? f.booktitle ?? f.publisher, vol].filter(Boolean).map((x) => inline(x!)).join(", ")].filter(Boolean).join(". ") + ".";
      out.push({ key: m[2], label, html });
    }
    return out;
  };
  const bibSection = (list: Bib[]) => {
    if (!list.length) return;
    const lis = list.map((b) => { const id = idOf(b.key); bib.set(b.key, { id, label: b.label, n: bib.size + 1 }); return `<li id="${id}" role="doc-biblioentry"><p>${b.html}</p></li>`; });
    items.push({ whole: true, html: `<section role="doc-bibliography"><h1>References</h1><ul>${lis.join("")}</ul></section>` });
  };
  const external = (names: string): Bib[] => { // BibTeX leaves a formatted .bbl next to the paper: prefer it, else format the .bib
    const bbl = find(posix.basename(main).replace(/\.tex$/i, ".bbl"), [""]);
    if (bbl) return bibItems(strip(files.get(bbl)!.toString("utf8"), keep));
    return names.split(",").flatMap((n) => { const p = find(n.trim(), [".bib", ""]); return p ? bibtex(files.get(p)!.toString("utf8")) : []; });
  };

  // ---- blocks
  const BREAK = /\n[ \t]*\n|\\(?:begin|end)\{|\\\[|\$\$|\\(?:part|chapter|(?:sub)*section)\b|\\(?:sub)?paragraph\b|\\item\b|\\appendix\b|\\(?:bibliography|printbibliography)\b|\u0001/g;
  const HEAD = /\\(part|chapter|section|subsection|subsubsection|paragraph|subparagraph)(\*?)\s*(?:\[[^\]]*\])?\s*(?=\{)/y;
  const LEVEL: Record<string, number> = { part: 1, chapter: 1, section: 1, subsection: 2, subsubsection: 3, paragraph: 4, subparagraph: 5 };
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

  function math(tex: string, numbered: boolean, label?: string) {
    const n = numbered ? ++count.equation : 0, id = numbered ? idOf(label ?? `eq_${n}`) : undefined;
    if (label && id) labels.set(label, { id, n: String(n), kind: "Equation" });
    items.push({ html: `<p role="math"${id ? ` id="${id}"` : ""}>${E(tex.trim())}</p>` });
  }
  const caption = (body: string) => { const c = cmds(body, "caption")[0]; return [c ? inline(c.arg).trim() : "", cmds(body, "label")[0]?.arg.trim()] as const; };
  function figure(kind: "figure" | "table", body: string) {
    const [cap, label] = caption(body), n = ++count[kind], id = idOf(label ?? `${kind}_${n}`);
    if (label) labels.set(label, { id, n: String(n), kind: kind === "table" ? "Table" : "Figure" });
    let inner: string;
    if (kind === "table") inner = table(body);
    else {
      const g = /\\includegraphics\*?\s*(?:\[([^\]]*)\])?\s*\{([^}]*)\}/.exec(body), file = g && find(g[2].trim(), ["", ".png", ".jpg", ".jpeg", ".gif", ".webp"]);
      const data = file && /\.(png|jpe?g|gif|webp)$/i.test(file) ? files.get(file)! : null, fits = !!data && data.length <= MAX_IMAGE && (images += data.length) <= MAX_IMAGES;
      const w = /width\s*=\s*([\d.]+)\s*\\(?:line|text)width/.exec(g?.[1] ?? "")?.[1], pct = w ? Math.round(+w * 100) : 0;
      const src = data && fits ? `data:image/${/\.png$/i.test(file!) ? "png" : /\.gif$/i.test(file!) ? "gif" : /\.webp$/i.test(file!) ? "webp" : "jpeg"};base64,${data.toString("base64")}` : PLACEHOLDER;
      inner = `<p><img src="${src}" alt="${E(src === PLACEHOLDER ? `${g?.[2] ?? "image"} (not imported)` : plain(cap))}"${pct >= 20 && pct <= 100 ? ` style="width:${pct}%"` : ""}/></p>`;
    }
    items.push({ html: `<figure id="${id}">${inner}<figcaption>${cap}</figcaption></figure>` });
  }
  function table(body: string) {
    const t = /\\begin\{(tabular[x*]?|tabulary|longtable)\}/.exec(body);
    if (!t) return "<table><tr><td></td></tr></table>";
    let at = t.index + t[0].length;
    at = optArg(body, at)[1];
    for (let k = /[x*y]$/.test(t[1]) ? 2 : 1; k--; ) at = brace(body, at)[1];
    const inner = body.slice(at, endOf(body, t[1], at)[0]).replace(/\\(?:toprule|midrule|bottomrule|botrule|hline|endhead|endfirsthead|endlastfoot|endfoot)\b|\\(?:cline|noalign|cmidrule|hhline)\s*(?:\([^)]*\))?\{[^}]*\}/g, "");
    const rows = split(inner, true).map((r) => split(r, false)).filter((r) => r.some((c) => c.trim()));
    const cell = (c: string, head: boolean) => {
      const span = /^\s*\\multicolumn\s*\{(\d+)\}\s*\{[^}]*\}\s*\{([^]*)\}\s*$/.exec(c), tag = head ? "th" : "td";
      return `<${tag}>${inline(span ? span[2] : c).trim()}</${tag}>` + `<${tag}></${tag}>`.repeat(span ? +span[1] - 1 : 0);
    };
    return `<table>${rows.map((r, i) => `<tr>${r.map((c) => cell(c, !i)).join("")}</tr>`).join("")}</table>`;
  }
  function list(name: string, body: string) {
    const re = /\\(begin|end)\{(?:itemize|enumerate|description)\}|\\item\b/g, parts: { label?: string; at: number; end: number }[] = [];
    for (let d = 0, m; (m = re.exec(body)); ) {
      if (m[1]) d += m[1] === "begin" ? 1 : -1;
      else if (!d) { const [label, next] = optArg(body, re.lastIndex); parts.push({ label: name === "description" ? label : undefined, at: next, end: body.length }); re.lastIndex = next; if (parts.length > 1) parts[parts.length - 2].end = m.index; }
    }
    const lis = parts.map((p) => {
      let h = flat(grab(() => blocks(body.slice(p.at, p.end)))) || "<p></p>";
      if (p.label !== undefined) h = /^<p>/.test(h) ? h.replace(/^<p>/, `<p><strong>${inline(p.label)}</strong> `) : `<p><strong>${inline(p.label)}</strong></p>` + h;
      return `<li>${/^<p>/.test(h) ? h : "<p></p>" + h}</li>`;
    });
    if (lis.length) items.push({ html: `<${name === "enumerate" ? "ol" : "ul"}>${lis.join("")}</${name === "enumerate" ? "ol" : "ul"}>` });
  }
  function env(name: string, body: string) {
    const base = name.replace(/\*$/, "");
    if (name === "abstract") abstract = `<section role="doc-abstract"><h1>Abstract</h1>${flat(grab(() => blocks(body)))}</section>`;
    else if (/^(IEEE)?keywords$/i.test(name)) keywords.push(...inline(body).split(/[;,]/).map((k) => plain(k)).filter(Boolean));
    else if (/^(itemize|enumerate|description)$/.test(base)) list(base, body);
    else if (/^(quote|quotation)$/.test(base)) { const h = flat(grab(() => blocks(body))); if (h) items.push({ html: `<blockquote>${h}</blockquote>` }); }
    else if (/^(equation|displaymath|math|align|eqnarray|flalign|multline|gather)$/.test(base)) {
      const label = cmds(body, "label")[0]?.arg.trim(), tex = body.replace(/\\label\s*\{[^}]*\}|\\(?:nonumber|notag)\b/g, "").trim();
      math(DISPLAY[base] ? `\\begin{${DISPLAY[base]}}${tex}\\end{${DISPLAY[base]}}` : tex, !name.endsWith("*") && base !== "displaymath" && base !== "math", label);
    }
    else if (base === "figure") figure("figure", body);
    else if (base === "table") figure("table", body);
    else if (/^(tabular[x*]?|longtable)$/.test(name)) { const t = table(`\\begin{${name}}${body}\\end{${name}}`); items.push({ html: `<figure>${t}<figcaption></figcaption></figure>` }); }
    else if (name === "thebibliography") bibSection(bibItems(body));
    else blocks(/^(multicols|minipage|adjustbox)$/.test(name) ? body.replace(/^\s*\{[^}]*\}/, "") : body); // Frontmatter, Backmatter, center, ...: just their content
  }
  function blocks(s: string) {
    const at = (re: RegExp, i: number) => { re.lastIndex = i; return re.exec(s); };
    for (let i = 0; (i = skip(s, i)) < s.length; ) {
      let m: RegExpExecArray | null;
      if ((m = at(/\\begin\{([^}]+)\}/y, i))) { const j = i + m[0].length, [e, after] = endOf(s, m[1], j); env(m[1], s.slice(j, e)); i = after; }
      else if ((m = at(HEAD, i))) {
        const j = close(s, i + m[0].length), level = LEVEL[m[1]], star = !!m[2], l = at(/\s*\\label\s*\{([^}]*)\}/y, j);
        let num = "";
        if (!star && level <= 3) { sec[level - 1]++; sec.fill(0, level); num = sec.slice(0, level).map((n, k) => (appendix && !k ? letters[n - 1] ?? n : n)).join("."); }
        const id = l ? idOf(l[1]) : undefined;
        if (l && num) labels.set(l[1].trim(), { id: id!, n: num, kind: appendix && level === 1 ? "Appendix" : "Section" });
        items.push({ h: level, id, html: inline(s.slice(i + m[0].length + 1, j - 1)).trim() });
        i = j + (l ? l[0].length : 0);
      }
      else if ((m = at(/\\\[/y, i))) { const e = s.indexOf("\\]", i); math(s.slice(i + 2, e < 0 ? s.length : e), false); i = e < 0 ? s.length : e + 2; }
      else if ((m = at(/\$\$/y, i))) { const e = s.indexOf("$$", i + 2); math(s.slice(i + 2, e < 0 ? s.length : e), false); i = e < 0 ? s.length : e + 2; }
      else if ((m = at(/\\appendix\b/y, i))) { appendix = true; sec.fill(0); i += m[0].length; }
      else if ((m = at(/\\(?:bibliography\s*\{([^}]*)\}|printbibliography(?:\s*\[[^\]]*\])?)/y, i))) { bibSection(external(m[1] ?? cmds(all, "addbibresource").map((c) => c.arg).join(","))); i += m[0].length; }
      else if ((m = at(/\u0001(\d+)\u0001/y, i))) { items.push({ html: `<pre><code>${E(keep[+m[1]])}</code></pre>` }); i += m[0].length; }
      else if ((m = at(/\\(?:end\s*\{[^}]*\}|item\b)/y, i))) i += m[0].length; // unmatched, nothing to close
      else {
        BREAK.lastIndex = i + 1;
        const b = BREAK.exec(s), e = b ? b.index : s.length, p = inline(s.slice(i, e)).trim();
        if (p) items.push({ html: `<p>${p}</p>` });
        i = e;
      }
    }
  }
  const abs = cmds(all, "abstract")[0];
  if (abs && !abstract) abstract = `<section role="doc-abstract"><h1>Abstract</h1>${flat(grab(() => blocks(abs.arg)))}</section>`;
  blocks(text);

  // ---- assemble
  let out = abstract, depth = 0;
  const closeTo = (n: number) => { for (; depth > n; depth--) out += "</section>"; };
  // The sections a style treats as given (unnumbered, like the abstract) are found by their id, so the headings the journal classes use get it.
  const NAMED: Record<string, string> = { "plain language summary": "plain-language-summary", "supplementary material": "supplementary-material", acknowledgments: "acknowledgments", acknowledgements: "acknowledgments",
    "data availability statement": "data-availability", "ethical standard": "ethical-standard", "author contribution": "author-contribution", "author contributions": "author-contribution", "funding statement": "funding", "competing interests": "competing-interests" };
  const named = (html: string) => NAMED[html.replace(/<[^>]*>|&#160;|&nbsp;/g, " ").replace(/\s+/g, " ").trim().toLowerCase()];
  const levels: number[] = []; // the heading level of each open section: a heading closes the sections at its level or deeper, so two \paragraph in a row are siblings
  for (const it of items) {
    if (it.whole) { closeTo(0); levels.length = 0; out += it.html; }
    else if (it.h) {
      const id = it.id ?? named(it.html), at = id && id === named(it.html) ? 1 : it.h; // a statement is a section of its own, wherever \paragraph put it
      while (levels.length && levels[levels.length - 1] >= at) levels.pop();
      levels.push(at); closeTo(levels.length - 1);
      out += `<section${id ? ` id="${id}"` : ""}><h1>${it.html}</h1>`; depth++;
    }
    else { if (!depth) { out += `<section id="front-matter"><h1>Front matter</h1>`; depth++; levels.push(1); } out += it.html; } // text before the first heading
  }
  closeTo(0);
  out = out.replace(/\u0002([RC])\u0003([^\u0004]*)\u0004/g, (_, k, p) => (k === "R" ? ref(p) : cite(p)));

  // ---- header: title, authors with affiliations, keywords
  const title = plain(inline(cmds(all, "title")[0]?.arg ?? "")).replace(/\s+/g, " ") || "Untitled";
  const addr = [...cmds(all, "address"), ...cmds(all, "affil"), ...cmds(all, "affiliation")].map((c, i) => ({ id: c.opt?.trim() ?? "", text: plain(inline(c.arg)).replace(/\s+/g, " ").replace(/\s+,/g, ",") }));
  const corresp = cmds(all, "corresp").map((c) => cmds(c.arg, "email")[0]?.arg ?? c.arg.trim())[0] ?? "";
  const people = cmds(all, "author").flatMap((c) => c.arg.split(/\\and\b|\\\\/).map((a) => ({
    name: plain(inline(a.replace(/\\(?:thanks|inst|textsuperscript)\s*\{[^}]*\}/g, ""))).replace(/\s+/g, " "), star: c.star,
    refs: [...(c.opt ?? "").split(","), ...[...a.matchAll(/\\(?:inst|textsuperscript)\s*\{([^}]*)\}/g)].flatMap((x) => x[1].split(","))].map((r) => r.trim()).filter(Boolean),
    email: cmds(a, "email")[0]?.arg ?? "",
  }))).filter((p) => p.name);
  const keyed = people.some((p) => p.refs.length);
  const used = [...new Set(people.flatMap((p) => (p.refs.length || keyed ? p.refs : addr.map((a, i) => a.id || String(i + 1)))))].filter((r) => addr.some((a, i) => (a.id || String(i + 1)) === r));
  const corr = people.findIndex((p) => p.star) >= 0 ? people.findIndex((p) => p.star) : 0;
  const head = people.map((p, i) => {
    const w = `about="#author_${i + 1}"`, email = p.email || (i === corr ? corresp : "");
    return `<meta ${w} typeof="schema:Person" property="schema:name" name="dc.creator" content="${E(p.name)}"/>`
      + (email ? `<meta ${w} property="schema:email" content="${E(email)}"/>` : "")
      + (p.star ? `<meta ${w} property="schema:contactPoint" content="corresponding author"/>` : "")
      + (p.refs.length || keyed ? p.refs : used).filter((r) => used.includes(r)).map((r) => `<link ${w} property="schema:affiliation" href="#affiliation_${used.indexOf(r) + 1}"/>`).join("");
  }).join("") + used.map((r, i) => `<meta about="#affiliation_${i + 1}" typeof="schema:Organization" property="schema:name" content="${E(addr.find((a, k) => (a.id || String(k + 1)) === r)!.text)}"/>`).join("");
  keywords.push(...cmds(all, "keywords").flatMap((c) => plain(inline(c.arg)).split(/[;,]/).map((k) => k.trim())));
  return rashShell(title, uploader, out || BLANK_BODY, (head || `<meta name="dc.creator" content="${E(uploader)}"/>`) + [...new Set(keywords.filter(Boolean))].map((k) => `<meta property="prism:keyword" content="${E(k)}"/>`).join(""));
}
