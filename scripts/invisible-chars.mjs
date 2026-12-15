// Fails when a text file holds a raw invisible or direction-changing character (U+200B, U+2028,
// U+202E and their kin). They hide in a diff, a raw U+2028 ends a JavaScript regex literal, and
// agents' tools turn written escapes into raw characters. Test data that needs one writes it
// as an escape. Binary files (a NUL byte, or not UTF-8) are skipped.
//   node scripts/invisible-chars.mjs            every file git tracks, as it is on disk
//   node scripts/invisible-chars.mjs --staged   the staged version of every staged file (pre-commit)
//   node scripts/invisible-chars.mjs <file>...  the files named
// Paths and git commands are relative to the current folder.
import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync } from "node:fs";

const INVISIBLE = new RegExp(
  "[\\u00AD\\u034F\\u061C\\u115F\\u1160\\u180E\\u200B-\\u200F\\u2028-\\u202E\\u2060-\\u2064" +
    "\\u2066-\\u206F\\u3164\\uFEFF\\uFFA0\\uFFF9-\\uFFFB\\u{E0000}-\\u{E007F}]",
  "gu",
);
const decoder = new TextDecoder("utf-8", { fatal: true });

/** Each raw invisible character in `bytes` as `line:column U+XXXX`; none for a binary file. */
function findInvisible(bytes) {
  if (bytes.includes(0)) return [];
  let text;
  try {
    text = decoder.decode(bytes);
  } catch {
    return [];
  }
  const found = [];
  text.split("\n").forEach((line, i) => {
    for (const m of line.matchAll(INVISIBLE)) {
      const code = m[0].codePointAt(0).toString(16).toUpperCase().padStart(4, "0");
      found.push(`${i + 1}:${m.index + 1} U+${code}`);
    }
  });
  return found;
}

function git(...args) {
  return execFileSync("git", args, { maxBuffer: 1 << 30 });
}

function main(args) {
  let files;
  let read;
  if (args[0] === "--staged") {
    files = git("diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z").toString();
    files = files.split("\0").filter(Boolean);
    read = (f) => git("show", `:${f}`);
  } else {
    files = args.length ? args : git("ls-files", "-z").toString().split("\0").filter(Boolean);
    // A deleted file, a symlink or a submodule has nothing to read.
    read = (f) =>
      lstatSync(f, { throwIfNoEntry: false })?.isFile() ? readFileSync(f) : Buffer.alloc(0);
  }
  let failed = 0;
  for (const f of files) {
    for (const at of findInvisible(read(f))) {
      console.error(`invisible-chars: ${f}:${at}: write it as an escape (\\u...) instead`);
      failed++;
    }
  }
  if (failed) process.exit(1);
}

main(process.argv.slice(2));
