// Writes a collection saved as one file, from docs/protocols/collection-file.md alone: a second hand
// beside the core's own, so that what the core opens is the format and not merely what it wrote.
import { crc32 } from "node:zlib";
import { type GivenCollection, pixel } from "./given-folders.ts";

export function collectionFile({ record, reads = 1, entries, cut }: GivenCollection): Uint8Array {
  const text = (value: string) => new TextEncoder().encode(value);
  // The two version numbers first, in these very bytes.
  const rest = JSON.stringify({ format: reads, ...record }).slice(1);
  const files: [string, Uint8Array][] = [
    ["squurl.json", text(`{"reads":${reads},${rest}`)],
    ...Object.entries(entries).map(([name, e]): [string, Uint8Array] => [
      name,
      e.color ? pixel(e.color) : text(e.text ?? ""),
    ]),
  ];
  const parts: Uint8Array[] = [];
  const directory: Uint8Array[] = [];
  let at = 0;
  for (const [name, bytes] of files) {
    const named = text(name);
    /** What the header before an entry and its line in the directory both say. */
    const facts = new DataView(new ArrayBuffer(26));
    facts.setUint16(0, 10, true); // the version that is needed: 1.0
    facts.setUint16(2, 0x0800, true); // the name is UTF-8
    facts.setUint16(4, 0, true); // stored
    facts.setUint32(6, 0x5a210000, true); // 1 January 2025, at midnight
    facts.setUint32(10, crc32(bytes), true);
    facts.setUint32(14, bytes.length, true);
    facts.setUint32(18, bytes.length, true);
    facts.setUint16(22, named.length, true);
    const shared = new Uint8Array(facts.buffer);
    const local = [text("PK\u0003\u0004"), shared, named, bytes];
    const place = new DataView(new ArrayBuffer(14));
    place.setUint32(10, at, true);
    directory.push(
      ...[text("PK\u0001\u0002"), new Uint8Array([10, 0]), shared],
      ...[new Uint8Array(place.buffer), named],
    );
    parts.push(...local);
    at += local.reduce((sum, part) => sum + part.length, 0);
  }
  const length = directory.reduce((sum, part) => sum + part.length, 0);
  const end = new DataView(new ArrayBuffer(18));
  end.setUint16(4, files.length, true);
  end.setUint16(6, files.length, true);
  end.setUint32(8, length, true);
  end.setUint32(12, at, true);
  const whole = Buffer.concat([
    ...parts,
    ...directory,
    text("PK\u0005\u0006"),
    new Uint8Array(end.buffer),
  ]);
  return cut ? whole.subarray(0, whole.length - 30) : whole;
}
