// Draws the picture scenario 71 adds (brand/PROVENANCE.md): 256 by 256, white dots on red, which
// the Mac's classifier reads as polka dots, with a "Squurl labels" text chunk that the mock core
// reads instead. Prints the PNG as base64, as the scenario embeds it:
// node packages/api/conformance/dots-picture.ts
import { crc32, deflateSync } from "node:zlib";

const size = 256;

function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(4);
  head.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const check = Buffer.alloc(4);
  check.writeUInt32BE(crc32(body));
  return Buffer.concat([head, body, check]);
}

export function dotsPicture(): Buffer {
  const rows: number[] = [];
  for (let y = 0; y < size; y++) {
    rows.push(0);
    for (let x = 0; x < size; x++) {
      const dot = ((x % 32) - 16) ** 2 + ((y % 32) - 16) ** 2 < 64;
      rows.push(...(dot ? [255, 255, 255] : [200, 20, 60]));
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.from(rows), { level: 9 })),
    chunk("tEXt", Buffer.from("Squurl labels\0polka dots", "latin1")),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  process.stdout.write(`${dotsPicture().toString("base64")}\n`);
}
