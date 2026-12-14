// `just release` (scripts/release/): its refusals, the files it writes, and install.sh against a
// server on 127.0.0.1. Everything happens in temporary folders; nothing is signed except ad hoc,
// nothing is installed outside them and no app is started (the "running" Squurl is `sleep`).
import { execFile, execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ChangesFileSchema, ReleaseFileSchema } from "../apps/site/src/build/release.ts";
import {
  appcast,
  buildNumber,
  datedChanges,
  installScript,
  newKey,
  releaseJson,
} from "./release/release.ts";

const run = promisify(execFile);
const HERE = realpathSync(new URL("./release/", import.meta.url).pathname);
const T = realpathSync(mkdtempSync(join(tmpdir(), "release-test-")));
afterAll(() => rmSync(T, { recursive: true, force: true }));
// Run from inside a git hook, this process may carry GIT_DIR and the like for the real repository
// (9 December: a push from a worktree made this test's commits there). No child sees them: the
// names are git's own list, as .githooks/pre-push unsets them, so a name git adds is dropped too.
const LOCAL = new Set(
  execFileSync("git", ["rev-parse", "--local-env-vars"], {
    env: { PATH: process.env.PATH },
    encoding: "utf8",
  })
    .split("\n")
    .filter(Boolean),
);
const env = (extra: Record<string, string> = {}): NodeJS.ProcessEnv => ({
  ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !LOCAL.has(k))),
  ...extra,
});
const COMMIT = [
  "-c",
  "core.hooksPath=/dev/null",
  "-c",
  "user.name=t",
  "-c",
  "user.email=t@example.com",
  "commit",
  "-q",
];

describe("versions", () => {
  it("are numbered by UP1's rule", () => {
    expect(buildNumber("1.0")).toBe(10000);
    expect(buildNumber("0.9")).toBe(900);
    expect(buildNumber("1.2.3")).toBe(10203);
    for (const bad of [
      "1",
      "1.0.0.0",
      "1.100",
      "v1.0",
      "1.0 ",
      "1.0\n",
      "1.0\u001b[31m",
      "\u202e1.0",
      "1.\u200b0",
      "\uff11.\uff10",
      `${"1".repeat(500)}.0`,
      "../1.0",
    ])
      expect(buildNumber(bad)).toBeNull();
  });

  it("are taken by `just release` as one argument, never as shell, and echoed without control characters", () => {
    const r = spawnSync("just", ["release", "1.0\u001b[2J; echo INJECTED"], {
      cwd: HERE,
      env: env(),
      encoding: "utf8",
    });
    expect(r.stdout).not.toContain("INJECTED");
    expect(r.stderr).toContain(
      "1.0?[2J; echo INJECTED is not a version as people write it, like 1.0 or 1.0.1.\n",
    );
    expect(r.status).not.toBe(0);
  });
});

describe("the refusals", () => {
  const key = newKey();
  const other = newKey();
  const outside = join(T, "outside");
  mkdirSync(outside);
  writeFileSync(join(outside, "update.key"), key.seed);
  writeFileSync(join(outside, "other.key"), other.seed);
  const SHA = "0123456789abcdef0123456789abcdef01234567";

  function repo(
    o: {
      version?: string;
      publicKey?: string;
      last?: string | null;
      entry?: string;
      tools?: "dmgbuild" | "sign_update";
    } = {},
  ): string {
    const dir = mkdtempSync(join(T, "repo-"));
    // Stand-ins for the tools, so the refusals after them can be reached; git ignores them.
    if (o.tools) {
      writeFileSync(join(dir, ".gitignore"), "tools/release/.venv/\nnative/.build/\n");
      const stub = (path: string) => {
        mkdirSync(join(dir, path, ".."), { recursive: true });
        writeFileSync(join(dir, path), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
      };
      stub("tools/release/.venv/bin/dmgbuild");
      if (o.tools === "sign_update")
        stub("native/.build/artifacts/sparkle/Sparkle/bin/sign_update");
      mkdirSync(join(dir, "native"), { recursive: true });
      writeFileSync(
        join(dir, "native/Package.resolved"),
        JSON.stringify({ pins: [{ location: "https://github.com/sparkle-project/Sparkle" }] }),
      );
    }
    mkdirSync(join(dir, "scripts"));
    symlinkSync(HERE, join(dir, "scripts/release"));
    mkdirSync(join(dir, "native/App"), { recursive: true });
    writeFileSync(
      join(dir, "native/App/project.yml"),
      `settings:\n  MARKETING_VERSION: "${o.version ?? "1.0"}"\n  SQUURL_UPDATE_PUBLIC_KEY: "${o.publicKey ?? key.publicKey}"\n`,
    );
    mkdirSync(join(dir, "release"));
    const last = o.last === undefined ? null : o.last;
    writeFileSync(
      join(dir, "release/release.json"),
      JSON.stringify(
        last && {
          version: last,
          date: "2026-01-01",
          size: 1,
          url: "https://example.com/a.dmg",
          installScript: true,
        },
      ),
    );
    writeFileSync(
      join(dir, "release/changes.json"),
      JSON.stringify([{ version: o.entry ?? "1.0", date: null, changes: ["A sentence."] }]),
    );
    for (const a of [
      ["init", "-q"],
      ["add", "-A"],
      [...COMMIT, "-m", "t"],
    ]) {
      execFileSync("git", a, { cwd: dir, env: env() });
    }
    return dir;
  }

  function release(
    dir: string,
    extra: Record<string, string>,
    version = "1.0",
  ): { status: number | null; stderr: string } {
    const clean = Object.fromEntries(
      Object.entries(process.env).filter(([k]) => !k.startsWith("SQUURL_") && !LOCAL.has(k)),
    );
    const r = spawnSync("bash", [join(HERE, "release.sh"), version], {
      cwd: dir,
      env: { ...clean, ...extra },
      encoding: "utf8",
    });
    return { status: r.status, stderr: r.stderr };
  }
  const good = { SQUURL_SIGN_IDENTITY: SHA, SQUURL_UPDATE_KEY_FILE: join(outside, "update.key") };

  it.each([
    [
      "a changed tree",
      () => {
        const d = repo();
        writeFileSync(join(d, "stray.txt"), "x");
        return release(d, good);
      },
      "The working tree has changes. Commit or stash them, then run just release again.",
    ],
    [
      "another MARKETING_VERSION",
      () => release(repo({ version: "0.9" }), good),
      "MARKETING_VERSION is 0.9, not 1.0. Set it (and AppVersion.current) and commit first.",
    ],
    [
      "a version not newer",
      () => release(repo({ last: "1.0" }), good),
      "1.0 is not newer than the last release, 1.0.",
    ],
    [
      "no changes entry",
      () => release(repo({ entry: "0.9" }), good),
      "release/changes.json has no entry for 1.0. Add one first.",
    ],
    [
      "no identity",
      () => release(repo(), { SQUURL_UPDATE_KEY_FILE: good.SQUURL_UPDATE_KEY_FILE }),
      "Set SQUURL_SIGN_IDENTITY to the SHA-1 of the signing identity.",
    ],
    [
      "an identity that is not a SHA-1",
      () => release(repo(), { ...good, SQUURL_SIGN_IDENTITY: "-" }),
      "SQUURL_SIGN_IDENTITY must be the 40-character SHA-1 of an identity.",
    ],
    [
      "no key file",
      () => release(repo(), { SQUURL_SIGN_IDENTITY: SHA }),
      "Set SQUURL_UPDATE_KEY_FILE to the update key's file.",
    ],
    [
      "a key file inside the repository",
      () => {
        const d = repo();
        writeFileSync(join(d, "update.key"), key.seed);
        execFileSync("git", ["add", "-A"], { cwd: d, env: env() });
        execFileSync("git", [...COMMIT, "-m", "k"], { cwd: d, env: env() });
        return release(d, { ...good, SQUURL_UPDATE_KEY_FILE: join(d, "update.key") });
      },
      "The update key's file is inside the repository. Keep it outside, then run just release again.",
    ],
    [
      "no public half committed",
      () => release(repo({ publicKey: "" }), good),
      "The update key's public half is not set in the build. Commit it first.",
    ],
    [
      "a key file that is not the committed half's",
      () => release(repo(), { ...good, SQUURL_UPDATE_KEY_FILE: join(outside, "other.key") }),
      "The update key's file does not match the public key in the build.",
    ],
    [
      "the release tools missing",
      () => release(repo(), good),
      "The release tools are missing. Run just release-tools first.",
    ],
    [
      "Sparkle's tools missing",
      () => release(repo({ tools: "dmgbuild" }), good),
      "sign_update is not in native/.build/artifacts/sparkle/Sparkle/bin. Fetch the Swift packages first: just build.",
    ],
    [
      "a Swift package not fetched",
      () => release(repo({ tools: "sign_update" }), good),
      "Fetch the Swift packages first: just build.",
    ],
  ])("refuses %s", (_name, act, sentence) => {
    const r = act();
    expect(r.stderr).toBe(`${sentence}\n`);
    expect(r.status).toBe(1);
  });

  it("makes its repository and commit there, whatever GIT_DIR and GIT_INDEX_FILE name", () => {
    const decoy = realpathSync(mkdtempSync(join(tmpdir(), "release-decoy-")));
    const at = (cwd: string, ...a: string[]) =>
      execFileSync("git", a, { cwd, env: env(), encoding: "utf8" });
    const saved = { GIT_DIR: process.env.GIT_DIR, GIT_INDEX_FILE: process.env.GIT_INDEX_FILE };
    try {
      at(decoy, "init", "-q");
      at(decoy, ...COMMIT, "--allow-empty", "-m", "decoy");
      const head = at(decoy, "rev-parse", "HEAD");
      const config = readFileSync(join(decoy, ".git/config"), "utf8");
      process.env.GIT_DIR = join(decoy, ".git");
      process.env.GIT_INDEX_FILE = join(decoy, ".git/index");
      let dir: string;
      try {
        dir = repo();
      } finally {
        for (const [k, v] of Object.entries(saved)) {
          if (v === undefined) delete process.env[k];
          else process.env[k] = v;
        }
      }
      expect(at(dir, "rev-parse", "--show-toplevel").trim()).toBe(realpathSync(dir));
      expect(at(dir, "log", "--format=%s")).toBe("t\n");
      expect(at(decoy, "rev-parse", "HEAD")).toBe(head);
      expect(at(decoy, "log", "--format=%s")).toBe("decoy\n");
      expect(at(decoy, "diff", "--cached", "--name-only")).toBe("");
      expect(readFileSync(join(decoy, ".git/config"), "utf8")).toBe(config);
    } finally {
      rmSync(decoy, { recursive: true, force: true });
    }
  });
});

describe("the secret scan", () => {
  it("finds an update key committed in a file named like one, and only there", () => {
    const dir = mkdtempSync(join(T, "leak-"));
    const seed = newKey().seed;
    writeFileSync(join(dir, "notes.txt"), `${seed}\n`);
    const commit = () => {
      execFileSync("git", ["add", "-Af"], { cwd: dir, env: env() });
      execFileSync("git", [...COMMIT, "-m", "t"], { cwd: dir, env: env() });
    };
    execFileSync("git", ["init", "-q"], { cwd: dir, env: env() });
    commit();
    const scan = () =>
      spawnSync(
        "gitleaks",
        [
          "detect",
          "--no-banner",
          "--redact",
          "--config",
          join(HERE, "../../.gitleaks.toml"),
          "--source",
          dir,
        ],
        { env: env() },
      ).status;
    expect(scan()).toBe(0);
    writeFileSync(join(dir, "update.key"), seed);
    commit();
    expect(scan()).toBe(1);
  });
});

describe("the files", () => {
  const signed = 'sparkle:edSignature="QUJD+/==" length="1234"';
  const feed = appcast({
    version: "1.0",
    signed,
    minimumSystemVersion: "26.0",
    pubDate: "Wed, 09 Dec 2026 10:00:00 +0000",
  });

  it("the feed holds this release only, with both versions, the length and the plain link", () => {
    expect(feed.match(/<item>/g)).toHaveLength(1);
    expect(feed).toContain("<title>Squurl 1.0</title>");
    expect(feed).toContain("<sparkle:version>10000</sparkle:version>");
    expect(feed).toContain("<sparkle:shortVersionString>1.0</sparkle:shortVersionString>");
    expect(feed).toContain("<sparkle:minimumSystemVersion>26.0</sparkle:minimumSystemVersion>");
    expect(feed).toContain("<link>https://squurl.com/changes#v1.0</link>");
    expect(feed).toContain(
      '<enclosure url="https://github.com/willgibs/squurl-releases/releases/download/v1.0/Squurl-1.0.zip" length="1234" type="application/octet-stream" sparkle:edSignature="QUJD+/=="/>',
    );
    expect(feed).not.toContain("releaseNotesLink");
  });

  it("release.json passes the site's schema", () => {
    const parsed = ReleaseFileSchema.parse(JSON.parse(releaseJson("1.0", "2026-12-09", 24117248)));
    expect(parsed).toEqual({
      version: "1.0",
      date: "2026-12-09",
      size: 24117248,
      url: "https://github.com/willgibs/squurl-releases/releases/download/v1.0/Squurl-1.0.dmg",
      installScript: true,
    });
  });

  it("changes.json gets the version's date and nothing else moves", () => {
    const before = readFileSync(new URL("../release/changes.json", import.meta.url), "utf8");
    const version = ChangesFileSchema.parse(JSON.parse(before))[0]?.version ?? "";
    const after = datedChanges(before, version, "2026-12-09");
    const lines = (s: string) => s.split("\n");
    const changed = lines(after).filter((l, i) => l !== lines(before)[i]);
    expect(changed).toEqual(['    "date": "2026-12-09",']);
  });
});

// Skipped off macOS: install.sh is tested against apps signed and verified with codesign.
describe.skipIf(process.platform !== "darwin")("install.sh", () => {
  let server: Server;
  let base = "";
  const files = new Map<string, Buffer>();
  beforeAll(async () => {
    server = createServer((req, res) => {
      const body = files.get(req.url ?? "");
      res.writeHead(body ? 200 : 404).end(body);
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  /** An ad hoc signed stand-in for Squurl.app: /usr/bin/true (or sleep) with the two versions. */
  function app(dir: string, short: string, exe = "/usr/bin/true", id = "com.squurl.app"): string {
    const a = join(dir, "Squurl.app");
    mkdirSync(join(a, "Contents/MacOS"), { recursive: true });
    cpSync(exe, join(a, "Contents/MacOS/Squurl"));
    writeFileSync(
      join(a, "Contents/Info.plist"),
      `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${id}</string><key>CFBundleExecutable</key><string>Squurl</string><key>CFBundleShortVersionString</key><string>${short}</string><key>CFBundleVersion</key><string>${buildNumber(short)}</string></dict></plist>`,
    );
    execFileSync("codesign", ["--force", "--sign", "-", a], { env: env() });
    return a;
  }

  const template = readFileSync(join(HERE, "install.sh.in"), "utf8");
  let n = 0;
  /** A release of `version` served on 127.0.0.1, and its install.sh. */
  function publish(
    version: string,
    o: { sumOf?: Buffer; servedAs?: string; id?: string } = {},
  ): string {
    const dir = join(T, `pub-${++n}`);
    mkdirSync(dir);
    const a = app(dir, version);
    const requirement = execFileSync("codesign", ["-d", "-r-", a], {
      env: env(),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (o.id) {
      rmSync(a, { recursive: true });
      app(dir, version, "/usr/bin/true", o.id);
    }
    execFileSync(
      "ditto",
      [
        "-c",
        "-k",
        "--sequesterRsrc",
        "--keepParent",
        join(dir, "Squurl.app"),
        join(dir, "Squurl.zip"),
      ],
      { env: env() },
    );
    const zip = readFileSync(join(dir, "Squurl.zip"));
    const name = `/${n}/Squurl-${version}.zip`;
    if (o.servedAs !== "missing") files.set(name, zip);
    const sha256 = createHash("sha256")
      .update(o.sumOf ?? zip)
      .digest("hex");
    const script = join(dir, "install.sh");
    writeFileSync(
      script,
      installScript(template, {
        version,
        url: `${base}${name}`,
        sha256,
        zipBytes: zip.length,
        requirement,
      }),
    );
    return script;
  }

  /** Runs install.sh with SQUURL_INSTALL_DIR and HOME in a fresh folder. */
  async function install(script: string, o: { setup?: (apps: string, home: string) => void } = {}) {
    const dir = mkdtempSync(join(T, "home-"));
    const apps = join(dir, "Apps");
    const home = join(dir, "home");
    mkdirSync(apps);
    mkdirSync(home);
    o.setup?.(apps, home);
    const r = await run("sh", [script], {
      env: env({ HOME: home, SQUURL_INSTALL_DIR: apps }),
    }).catch((e: { code: number; stdout: string; stderr: string }) => e);
    return { code: "code" in r ? r.code : 0, out: r.stdout, err: r.stderr, apps, home };
  }

  it("installs a fresh copy and says each thing it did", async () => {
    const r = await install(publish("1.0"));
    expect(r.out).toBe(
      "Downloading Squurl 1.0 (1 MB)…\nChecking its signature… ok\nInstalled in Applications.\nOpen it from Applications, or type: open -a Squurl\n",
    );
    expect(r.code).toBe(0);
    execFileSync("codesign", ["--verify", "--strict", "--deep", join(r.apps, "Squurl.app")], {
      env: env(),
    });
  });

  it("falls back to ~/Applications when the first folder cannot be written", async () => {
    const r = await install(publish("1.0"), { setup: (apps) => chmodSync(apps, 0o555) });
    expect(r.out).toContain("Installed in Applications in your home folder.\n");
    expect(existsSync(join(r.home, "Applications/Squurl.app"))).toBe(true);
    chmodSync(r.apps, 0o755);
  });

  it("refuses when neither folder can be written", async () => {
    const r = await install(publish("1.0"), {
      setup: (apps, home) => {
        chmodSync(apps, 0o555);
        chmodSync(home, 0o555);
      },
    });
    expect(r.err).toBe(
      "Neither /Applications nor ~/Applications can be written. Nothing was changed.\n",
    );
    expect(r.code).toBe(1);
    chmodSync(r.apps, 0o755);
    chmodSync(r.home, 0o755);
  });

  it("moves an older Squurl to the Trash, named with its version, then puts the new one in place", async () => {
    const r = await install(publish("1.0"), {
      setup: (apps, home) => {
        app(apps, "0.9");
        mkdirSync(join(home, ".Trash/Squurl 0.9.app"), { recursive: true });
      },
    });
    expect(r.out).toContain("Replaced Squurl 0.9 with 1.0. The old one is in the Trash.\n");
    expect(existsSync(join(r.home, ".Trash/Squurl 0.9 2.app/Contents/Info.plist"))).toBe(true);
    expect(readFileSync(join(r.apps, "Squurl.app/Contents/Info.plist"), "utf8")).toContain(
      "<string>10000</string>",
    );
  });

  it("leaves a Squurl that is not older", async () => {
    const r = await install(publish("1.0"), { setup: (apps) => app(apps, "1.0.1") });
    expect(r.out).toBe(
      "Squurl 1.0.1 is already installed; it is not older than 1.0. Nothing was changed.\n",
    );
    expect(r.code).toBe(0);
  });

  it("refuses while Squurl is open", async () => {
    let child: ReturnType<typeof spawn> | undefined;
    try {
      const r = await install(publish("1.0"), {
        setup: (apps) => {
          const a = app(apps, "0.9", "/bin/sleep");
          child = spawn(join(a, "Contents/MacOS/Squurl"), ["30"], { env: env(), stdio: "ignore" });
        },
      });
      expect(r.err).toBe("Squurl is open. Quit it, then run this again.\n");
      expect(r.code).toBe(1);
    } finally {
      child?.kill();
    }
  });

  it("says a running Squurl that is not older is already installed", async () => {
    let child: ReturnType<typeof spawn> | undefined;
    try {
      const r = await install(publish("1.0"), {
        setup: (apps) => {
          const a = app(apps, "1.0", "/bin/sleep");
          child = spawn(join(a, "Contents/MacOS/Squurl"), ["30"], { env: env(), stdio: "ignore" });
        },
      });
      expect(r.out).toBe(
        "Squurl 1.0 is already installed; it is not older than 1.0. Nothing was changed.\n",
      );
      expect(r.code).toBe(0);
    } finally {
      child?.kill();
    }
  });

  it("refuses a download that does not match its checksum, and one that failed", async () => {
    const bad = await install(publish("1.0", { sumOf: Buffer.from("something else") }));
    expect(bad.err).toBe("The download does not match its checksum. Nothing was changed.\n");
    expect(bad.code).toBe(1);
    const gone = await install(publish("1.0", { servedAs: "missing" }));
    expect(gone.err).toBe("The download failed. Nothing was changed.\n");
    expect(gone.code).toBe(1);
  });

  it("refuses an app that is whole but not Squurl's", async () => {
    const r = await install(publish("1.0", { id: "com.example.other" }));
    expect(r.out).toBe("Downloading Squurl 1.0 (1 MB)…\nChecking its signature… \n");
    expect(r.err).toBe("The download's signature is not Squurl's. Nothing was changed.\n");
    expect(existsSync(join(r.apps, "Squurl.app"))).toBe(false);
  });

  it("curl leaves no quarantine attribute on what it fetches", async () => {
    const script = publish("1.0");
    const zip = join(T, "fetched.zip");
    const url = /^URL='(.*)'$/m.exec(readFileSync(script, "utf8"))?.[1] ?? "";
    await run("curl", ["-fsSL", "-o", zip, url], { env: env() });
    const r = spawnSync("xattr", ["-p", "com.apple.quarantine", zip], {
      env: env(),
      encoding: "utf8",
    });
    expect(r.status).toBe(1);
  });
});
