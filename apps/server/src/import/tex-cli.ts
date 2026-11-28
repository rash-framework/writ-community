// node src/import/tex-cli.ts <folder|.zip> [out.html]: LaTeX project -> RASH file (then import it with "Import RASH").
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { parseHTML } from "linkedom";
import { setDOM, parseRASH, rashProblems } from "@writeditor/rash";
import { latexToRash, readFolder, unzip } from "./tex.ts";

const [src, out = "paper.html"] = process.argv.slice(2);
if (!src) { console.error("usage: node src/import/tex-cli.ts <folder|.zip> [out.html]"); process.exit(1); }
const html = latexToRash(statSync(src).isDirectory() ? readFolder(src) : unzip(readFileSync(src)), "Author");
setDOM(parseHTML("<!doctype html><html><body></body></html>"));
const problems = rashProblems(parseRASH(html));
if (problems.length) console.error("RASH problems:", problems);
writeFileSync(out, html);
console.log(`wrote ${out}`);
