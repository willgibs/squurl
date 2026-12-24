// What lies under `${given}` in a scenario: folders a person might bring in (README "Bringing in
// folders"). The mock knows this table and reads no disk; for the real core the adapters make it.
import { mkdirSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export interface GivenFile {
  /** Under `${given}`. */
  path: string;
  /** A picture of this one color: two of the same color are the same picture. */
  color?: string;
  /** What a file that is no picture holds. */
  text?: string;
  /** A symbolic link to this path under `${given}`. */
  link?: string;
  /** When it was made and last changed. */
  at?: string;
}

export const GIVEN_FILES: readonly GivenFile[] = [
  { path: "Inspiration/cover.gif", color: "#d9542b", at: "2016-03-12T10:00:00.000Z" },
  { path: "Inspiration/notes.txt", text: "Printer opens at nine.\n" },
  { path: "Inspiration/.hidden.gif", color: "#101010" },
  { path: "Inspiration/linked.gif", link: "loose.gif" },
  { path: "Inspiration/Posters/poster.gif", color: "#2b6cd9", at: "2018-07-01T10:00:00.000Z" },
  { path: "Inspiration/Posters/Swiss/grid.gif", color: "#e0c02b", at: "2020-01-05T10:00:00.000Z" },
  {
    path: "Inspiration/Posters/Swiss/1950s/zurich.gif",
    color: "#3a8f4f",
    at: "2012-11-30T10:00:00.000Z",
  },
  { path: "Inspiration/Type/again.gif", color: "#d9542b", at: "2014-02-02T10:00:00.000Z" },
  { path: "Inspiration/Type/type.gif", color: "#7a3ad9", at: "2022-09-09T10:00:00.000Z" },
  { path: "Inspiration/Sketch.app/icon.gif", color: "#202020" },
  { path: "Notes/readme.txt", text: "No pictures here.\n" },
  { path: "loose.gif", color: "#8fd0c8", at: "2019-04-04T10:00:00.000Z" },
];

/** A folder with nothing in it. */
export const GIVEN_EMPTY = "Inspiration/Empty";

/** A GIF of one pixel. */
export function pixel(color: string): Uint8Array {
  const rgb = [1, 3, 5].map((i) => Number.parseInt(color.slice(i, i + 2), 16));
  const head = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 0, 1, 0, 0x80, 0, 0];
  return new Uint8Array([
    ...head,
    ...rgb,
    0,
    0,
    0,
    0x2c,
    ...[0, 0, 0, 0, 1, 0, 1, 0, 0],
    ...[2, 2, 0x44, 1, 0, 0x3b],
  ]);
}

/** Makes the folders inside `root`, for a core that reads the disk. */
export function makeGivenFolders(root: string): void {
  mkdirSync(join(root, GIVEN_EMPTY), { recursive: true });
  for (const file of GIVEN_FILES) {
    const path = join(root, file.path);
    mkdirSync(dirname(path), { recursive: true });
    if (file.link) symlinkSync(join(root, file.link), path);
    else writeFileSync(path, file.color ? pixel(file.color) : (file.text ?? ""));
    if (file.at) utimesSync(path, new Date(file.at), new Date(file.at));
  }
}
