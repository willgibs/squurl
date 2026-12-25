// What a change adds to the code the window loads before its first screen, and by which modules.
// Every build notes what each module brings (vite.config.ts) and what all of it weighs
// (check-bundle.ts). On a pull request, `node first-screen.ts <main's list>` says what grew against
// main, as a notice on the run (.github/workflows/ci.yml). It never fails: the limit alone does.
import { existsSync, readFileSync } from "node:fs";
import { argv } from "node:process";
import { fileURLToPath } from "node:url";

/** Where a build leaves its list: outside `dist`, which goes into the app whole. */
export const FIRST_SCREEN = new URL("./node_modules/.cache/first-screen.json", import.meta.url);

export interface FirstScreen {
  /** All of it, compressed, in bytes. */
  size: number;
  /** How long each module's code is, in characters, before it is made small. */
  modules: Readonly<Record<string, number>>;
}

/**
 * What a character of our own code weighs once it is made small and compressed, in bytes: the middle of our
 * modules over 200 bytes, measured by a source map. Four in five are within 30 percent of it.
 */
const WEIGHS = 0.19;
/** Growth worth saying, of the whole or of one module; and the least a module named beside it has. */
const GREW = 500;
const NAMED = 100;
const MOST = 8;

const kb = (bytes: number) => (bytes / 1000).toFixed(1);
const signed = (bytes: number) => `${bytes < 0 ? "−" : "+"}${kb(Math.abs(bytes))}`;

/** What grew from `main` to `now`, in a line; null when nothing did by more than half a KB. */
export function growth(main: FirstScreen, now: FirstScreen): string | null {
  const names = new Set([...Object.keys(main.modules), ...Object.keys(now.modules)]);
  const changed = [...names]
    .map((name) => [name, WEIGHS * ((now.modules[name] ?? 0) - (main.modules[name] ?? 0))] as const)
    .sort(([, a], [, b]) => b - a);
  const whole = now.size - main.size;
  if (whole <= GREW && !changed.some(([, by]) => by > GREW)) return null;
  const named = changed.filter(([, by]) => Math.abs(by) >= NAMED);
  const said = named.slice(0, MOST).map(([name, by]) => `${name} ${signed(by)}`);
  if (named.length > MOST) said.push(`and ${named.length - MOST} more`);
  const modules = said.length > 0 ? ` By module, about: ${said.join(", ")}.` : "";
  return `The first screen loads ${kb(now.size)} KB, ${signed(whole)} against main.${modules}`;
}

if (argv[1] === fileURLToPath(import.meta.url)) {
  const read = (file: string | URL) => JSON.parse(readFileSync(file, "utf8")) as FirstScreen;
  const main = argv[2];
  if (!main || !existsSync(main)) console.log("first screen: no list of main's to compare with");
  else {
    const said = growth(read(main), read(FIRST_SCREEN));
    if (said)
      console.log(`${process.env.GITHUB_ACTIONS ? "::notice title=First screen::" : ""}${said}`);
    else console.log("first screen: nothing grew by more than half a KB");
  }
}
