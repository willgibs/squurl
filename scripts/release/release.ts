// The parts of `just release` that are text and checks, for release.sh to call and the tests to
// read (scripts/release.test.ts). Nothing here reaches the network. Run from the repository's
// root: `node scripts/release/release.ts <command> …`.
import { createPrivateKey, createPublicKey, randomBytes, sign, verify } from "node:crypto";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ChangesFileSchema,
  ReleaseFileSchema,
  ReleaseSchema,
} from "../../apps/site/src/build/release.ts";

export const RELEASES = "https://github.com/willgibs/squurl-releases/releases/download";

/** A refusal: its sentence is printed on stderr and the command exits 1. */
export class Refusal extends Error {}

/** The build number: major × 10000 + minor × 100 + patch ("1.0" is 10000), or null. */
export function buildNumber(version: string): number | null {
  const m = /^(\d{1,4})\.(\d{1,2})(?:\.(\d{1,2}))?$/.exec(version);
  if (!m) return null;
  return Number(m[1]) * 10000 + Number(m[2]) * 100 + Number(m[3] ?? 0);
}

function setting(root: string, name: string): string | null {
  const yml = readFileSync(resolve(root, "native/App/project.yml"), "utf8");
  const m = new RegExp(`^\\s*${name}:\\s*"([^"]*)"\\s*$`, "m").exec(yml);
  return m ? (m[1] ?? "") : null;
}

/** The four checks of the tree, in order; the rehearsal skips them. */
export function checkTree(root: string, version: string): void {
  const number = buildNumber(version);
  const found = setting(root, "MARKETING_VERSION");
  if (found !== version) {
    throw new Refusal(
      `MARKETING_VERSION is ${found}, not ${version}. Set it (and AppVersion.current) and commit first.`,
    );
  }
  const last = ReleaseFileSchema.parse(
    JSON.parse(readFileSync(resolve(root, "release/release.json"), "utf8")),
  );
  if (last !== null && (number ?? 0) <= (buildNumber(last.version) ?? 0)) {
    throw new Refusal(`${version} is not newer than the last release, ${last.version}.`);
  }
  const changes = ChangesFileSchema.parse(
    JSON.parse(readFileSync(resolve(root, "release/changes.json"), "utf8")),
  );
  if (!changes.some((c) => c.version === version)) {
    throw new Refusal(`release/changes.json has no entry for ${version}. Add one first.`);
  }
}

const PKCS8 = Buffer.from("302e020100300506032b657004220420", "hex");
const SPKI = Buffer.from("302a300506032b6570032100", "hex");

function privateKey(seedBase64: string) {
  const seed = Buffer.from(seedBase64.trim(), "base64");
  if (seed.length !== 32)
    throw new Refusal("The update key's file does not match the public key in the build.");
  return createPrivateKey({ key: Buffer.concat([PKCS8, seed]), format: "der", type: "pkcs8" });
}

/** The public half of a key file (the base64 32-byte seed sign_update reads), in base64. */
export function publicHalf(seedBase64: string): string {
  const spki = createPublicKey(privateKey(seedBase64)).export({ format: "der", type: "spki" });
  return spki.subarray(SPKI.length).toString("base64");
}

/** A throwaway key for the rehearsal: the seed's base64 and its public half. */
export function newKey(): { seed: string; publicKey: string } {
  const seed = randomBytes(32).toString("base64");
  return { seed, publicKey: publicHalf(seed) };
}

/** The key file must be the private half of the committed SQUURL_UPDATE_PUBLIC_KEY: a fixed
 *  string signed with the file is checked against the committed half. */
export function checkKey(committed: string | null, seedBase64: string): void {
  if (!committed)
    throw new Refusal("The update key's public half is not set in the build. Commit it first.");
  const message = Buffer.from("squurl release key check");
  let ok = false;
  try {
    const raw = Buffer.from(committed, "base64");
    const pub = createPublicKey({ key: Buffer.concat([SPKI, raw]), format: "der", type: "spki" });
    ok =
      raw.length === 32 && verify(null, message, pub, sign(null, message, privateKey(seedBase64)));
  } catch {
    ok = false;
  }
  if (!ok) throw new Refusal("The update key's file does not match the public key in the build.");
}

const xml = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export interface FeedItem {
  version: string;
  /** What `sign_update --ed-key-file <key> <zip>` printed: `sparkle:edSignature="…" length="…"`. */
  signed: string;
  minimumSystemVersion: string;
  pubDate: string;
}

/** The feed, before sign_update embeds its signature: this release only, no notes link. */
export function appcast(item: FeedItem): string {
  const sig = /sparkle:edSignature="([A-Za-z0-9+/=]+)"/.exec(item.signed)?.[1];
  const length = /length="(\d+)"/.exec(item.signed)?.[1];
  const number = buildNumber(item.version);
  if (!sig || !length || number === null) throw new Error(`appcast: cannot read ${item.signed}`);
  const v = item.version;
  return `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle">
  <channel>
    <title>Squurl</title>
    <item>
      <title>Squurl ${xml(v)}</title>
      <link>https://squurl.com/changes#v${xml(v)}</link>
      <sparkle:version>${number}</sparkle:version>
      <sparkle:shortVersionString>${xml(v)}</sparkle:shortVersionString>
      <sparkle:minimumSystemVersion>${xml(item.minimumSystemVersion)}</sparkle:minimumSystemVersion>
      <pubDate>${xml(item.pubDate)}</pubDate>
      <enclosure url="${RELEASES}/v${xml(v)}/Squurl-${xml(v)}.zip" length="${length}" type="application/octet-stream" sparkle:edSignature="${sig}"/>
    </item>
  </channel>
</rss>
`;
}

export interface InstallFacts {
  version: string;
  url: string;
  sha256: string;
  zipBytes: number;
  requirement: string;
}

/** install.sh from its template: every @NAME@ replaced, each value checked to be safe inside
 *  single quotes. */
export function installScript(template: string, f: InstallFacts): string {
  const values: Record<string, string> = {
    VERSION: f.version,
    BUILD: String(buildNumber(f.version)),
    URL: f.url,
    SHA256: f.sha256,
    SIZE: `${Math.max(1, Math.round(f.zipBytes / 1_000_000))} MB`,
    // An ad hoc signature's line starts "# designated =>"; an identity's "designated =>".
    REQUIREMENT: f.requirement.replace(/^#?\s*designated => /, ""),
  };
  if (!/^[0-9a-f]{64}$/.test(f.sha256)) throw new Error("install.sh: not a SHA-256");
  const out = template.replace(/@([A-Z0-9]+)@/g, (_, name: string) => {
    const value = values[name];
    if (value === undefined || /['\n\\]/.test(value)) throw new Error(`install.sh: bad @${name}@`);
    return value;
  });
  return out;
}

/** release/release.json for this release, checked by the site's own schema. */
export function releaseJson(version: string, date: string, dmgBytes: number): string {
  const release = ReleaseSchema.parse({
    version,
    date,
    size: dmgBytes,
    url: `${RELEASES}/v${version}/Squurl-${version}.dmg`,
    installScript: true,
  });
  return `${JSON.stringify(release, null, 2)}\n`;
}

/** release/changes.json with the version's date set and nothing else moved. */
export function datedChanges(text: string, version: string, date: string): string {
  const list = ChangesFileSchema.parse(JSON.parse(text));
  const entry = list.find((c) => c.version === version);
  if (!entry) throw new Refusal(`release/changes.json has no entry for ${version}. Add one first.`);
  entry.date = date;
  return `${JSON.stringify(ChangesFileSchema.parse(list), null, 2)}\n`;
}

function main(argv: string[]): void {
  const [cmd, ...a] = argv;
  const root = process.cwd();
  const arg = (i: number): string => {
    const v = a[i];
    if (v === undefined) throw new Error(`${cmd}: missing argument ${i + 1}`);
    return v;
  };
  switch (cmd) {
    case "number": {
      const n = buildNumber(arg(0));
      // The value is echoed with control and invisible characters shown as "?", so a typed
      // escape sequence or direction override cannot rewrite the terminal's line.
      if (n === null)
        throw new Refusal(
          `${arg(0).replace(/[\p{Cc}\p{Cf}]/gu, "?")} is not a version as people write it, like 1.0 or 1.0.1.`,
        );
      console.log(n);
      return;
    }
    case "check-tree":
      checkTree(root, arg(0));
      return;
    case "check-key":
      checkKey(setting(root, "SQUURL_UPDATE_PUBLIC_KEY"), readFileSync(arg(0), "utf8"));
      return;
    case "keygen": {
      const key = newKey();
      writeFileSync(arg(0), key.seed, { mode: 0o600 });
      console.log(key.publicKey);
      return;
    }
    case "appcast":
      writeFileSync(
        arg(0),
        appcast({ version: arg(1), signed: arg(2), minimumSystemVersion: arg(3), pubDate: arg(4) }),
      );
      return;
    case "install-script":
      writeFileSync(
        arg(0),
        installScript(readFileSync(arg(1), "utf8"), {
          version: arg(2),
          url: arg(3),
          sha256: arg(4),
          zipBytes: Number(arg(5)),
          requirement: readFileSync(arg(6), "utf8").trim(),
        }),
        { mode: 0o644 },
      );
      return;
    case "release-json":
      writeFileSync(arg(0), releaseJson(arg(1), arg(2), Number(arg(3))));
      return;
    case "date-changes":
      writeFileSync(arg(0), datedChanges(readFileSync(arg(0), "utf8"), arg(1), arg(2)));
      return;
    default:
      throw new Error(`release.ts: unknown command ${cmd}`);
  }
}

// Run as a command (release.sh calls it through a symbolic link in the tests).
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  }
}
