// /appcast.xml and /install.sh: `just release` writes them into release/ beside release.json
// (scripts/release/, docs/adr/0012-release-files-and-where-they-are-served.md), and the build
// copies them into dist/ as they are when they exist. A test build takes them from beside its
// SQUURL_RELEASE_FILE. Their content types are set in src/static/_headers.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { releasePath } from "./release.ts";

export const RELEASE_FILES = ["appcast.xml", "install.sh"] as const;

export function releaseFiles(dir = dirname(releasePath())): { fileName: string; source: Buffer }[] {
  return RELEASE_FILES.filter((name) => existsSync(join(dir, name))).map((name) => ({
    fileName: name,
    source: readFileSync(join(dir, name)),
  }));
}
