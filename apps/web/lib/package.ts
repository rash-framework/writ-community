// The paper as RASH a browser shows on its own (issue #5): index.html with RASH's own viewer (rash-framework/rash 0.7: Bootstrap,
// jQuery, rash.css and rash.js, which draws the title, authors and keywords from the head), those files beside it, and every
// inline figure (a data: URL in the editor) as a file under img/. The viewer files live in public/rash (see SOURCE.txt there).
import { anonymize } from "@writeditor/rash";
import { zip } from "./zip.ts";

type File = { name: string; data: Uint8Array<ArrayBuffer> };
const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/svg+xml": "svg" };

/** The viewer's files, as paths under /rash/ on the web app and in the zip. */
export const VIEWER = ["css/bootstrap.min.css", "css/rash.css", "js/jquery.min.js", "js/jquery.xpath.min.js", "js/bootstrap.min.js", "js/rash.js",
  ...["eot", "svg", "ttf", "woff", "woff2"].map((e) => `fonts/glyphicons-halflings-regular.${e}`), "LICENSE"];
// RASH's template head (template.html), with MathJax from cdnjs: the template's cdn.mathjax.org closed in 2017.
const HEAD = '<meta charset="utf-8"/><meta name="viewport" content="width=device-width, initial-scale=1"/>'
  + '<link rel="stylesheet" href="css/bootstrap.min.css"/><link rel="stylesheet" href="css/rash.css"/>'
  // No layout menu in rash.js's footer (the export is shown in one layout), and no annotation sidebar (an export has no annotations).
  + '<style>footer.footer .btn-group,aside#annotations{display:none}</style>'
  + ["js/jquery.min.js", "js/jquery.xpath.min.js", "js/bootstrap.min.js", "js/rash.js", "https://cdnjs.cloudflare.com/ajax/libs/mathjax/2.7.9/MathJax.js?config=TeX-MML-AM_HTMLorMML"]
    .map((s) => `<script src="${s}"></script>`).join("");

/** The paper with the viewer in its head, loaded from beside the page (the zip, or public/rash for the preview). */
export const withViewer = (rash: string) => rash.replace(/<head[^>]*>/, (h) => h + HEAD);

/** The files of the zip, given the viewer's files. */
export function packageFiles(rash: string, viewer: File[]): File[] {
  const img: File[] = [];
  const html = rash.replace(/src="data:([^;,"]+)((?:;[^;,"]*)*),([^"]*)"/g, (_, type: string, params: string, body: string) => {
    const data = /;base64/i.test(params) ? Uint8Array.from(atob(body), (c) => c.charCodeAt(0)) : new TextEncoder().encode(decodeURIComponent(body));
    const name = `img/figure-${img.length + 1}.${EXT[type.toLowerCase()] ?? "bin"}`;
    img.push({ name, data });
    return `src="${name}"`;
  });
  return [{ name: "index.html", data: new TextEncoder().encode(withViewer(html)) as Uint8Array<ArrayBuffer> }, ...viewer, ...img];
}

/** The zip, with the viewer's files read from the web app at `base` (its /rash/ folder). */
export async function rashPackage(rash: string, base: string): Promise<Blob> {
  const viewer = await Promise.all(VIEWER.map(async (name) => {
    const r = await fetch(base + name);
    if (!r.ok) throw new Error(`${name}: ${r.status}`);
    return { name, data: new Uint8Array(await r.arrayBuffer()) };
  }));
  return zip(packageFiles(rash, viewer));
}

/** The paper for blind review: no authors, affiliations or acknowledgements (the same as the server strips from the PDF). */
export function blind(rash: string): string {
  const doc = new DOMParser().parseFromString(rash, "text/html");
  anonymize(doc);
  return "<!DOCTYPE html>" + doc.documentElement.outerHTML;
}
