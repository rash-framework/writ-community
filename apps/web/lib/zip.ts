// A store-only .zip, enough to send a picked folder to the server as one upload. shortcut: no compression and no zip64; the server accepts 15 MB.
const TABLE = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc32 = (b: Uint8Array) => { let c = -1; for (const x of b) c = TABLE[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };

export function zip(files: { name: string; data: Uint8Array<ArrayBuffer> }[]): Blob {
  const parts: BlobPart[] = [], central: BlobPart[] = [];
  let offset = 0, size = 0;
  for (const { name, data } of files) {
    const n = new TextEncoder().encode(name), crc = crc32(data);
    const head = (len: number, fill: (v: DataView) => void) => { const b = new Uint8Array(len), v = new DataView(b.buffer); fill(v); return b; };
    const common = (v: DataView, at: number) => { v.setUint16(at, 20, true); v.setUint16(at + 2, 0x0800, true); v.setUint32(at + 10, crc, true); v.setUint32(at + 14, data.length, true); v.setUint32(at + 18, data.length, true); v.setUint16(at + 22, n.length, true); };
    const local = head(30, (v) => { v.setUint32(0, 0x04034b50, true); common(v, 4); });
    central.push(head(46, (v) => { v.setUint32(0, 0x02014b50, true); v.setUint16(4, 20, true); common(v, 6); v.setUint32(42, offset, true); }), n);
    parts.push(local, n, data);
    offset += 30 + n.length + data.length; size += 46 + n.length;
  }
  const end = new Uint8Array(22), v = new DataView(end.buffer);
  v.setUint32(0, 0x06054b50, true); v.setUint16(8, files.length, true); v.setUint16(10, files.length, true); v.setUint32(12, size, true); v.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end], { type: "application/zip" });
}
