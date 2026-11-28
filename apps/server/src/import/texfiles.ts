// Reading a LaTeX project: a .zip or a folder into a map of path -> bytes.
import { inflateRawSync } from "node:zlib";
import { readdirSync, readFileSync } from "node:fs";
import { posix } from "node:path";
import { HttpError } from "../errors.ts";
import { assertZipBounded } from "./docx.ts";

export type Files = Map<string, Buffer>;
export const WANT = /\.(tex|bbl|bib|png|jpe?g|gif|webp)$/i;

/** Only the files LaTeX import can use are inflated; the zip is first checked against bombs. */
export function unzip(buf: Buffer): Files {
  try { assertZipBounded(buf); } catch { throw new HttpError(400, "That .zip is invalid or too large once unpacked"); }
  const files: Files = new Map();
  for (let at = buf.readUInt32LE(buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06])) + 16); at + 46 <= buf.length && buf.readUInt32LE(at) === 0x02014b50; ) {
    const method = buf.readUInt16LE(at + 10), csize = buf.readUInt32LE(at + 20), local = buf.readUInt32LE(at + 42), n = buf.readUInt16LE(at + 28);
    const name = buf.toString("utf8", at + 46, at + 46 + n);
    at += 46 + n + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
    if (!WANT.test(name) || name.startsWith("__MACOSX/")) continue;
    const from = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28), data = buf.subarray(from, from + csize);
    files.set(name, method === 0 ? data : inflateRawSync(data));
  }
  return files;
}

/** A folder on this machine (CLI only: the server never takes paths from clients). Symlinks are not followed. */
export function readFolder(dir: string, rel = "", files: Files = new Map(), depth = 0): Files {
  for (const e of readdirSync(posix.join(dir, rel), { withFileTypes: true })) {
    const p = posix.join(rel, e.name);
    if (e.isDirectory() && depth < 6 && !/^(\.|node_modules$)/.test(e.name)) readFolder(dir, p, files, depth + 1);
    else if (e.isFile() && WANT.test(e.name)) files.set(p, readFileSync(posix.join(dir, p)));
  }
  return files;
}

/** The .tex file with \begin{document}; the shallowest, then the biggest, when a project has several. */
export function mainTex(files: Files) {
  const main = [...files.keys()].filter((k) => /\.tex$/i.test(k) && /\\begin\{document\}/.test(files.get(k)!.toString("utf8")))
    .sort((a, b) => a.split("/").length - b.split("/").length || files.get(b)!.length - files.get(a)!.length)[0];
  if (!main) throw new HttpError(400, "No .tex file with \\begin{document} found");
  return main;
}
