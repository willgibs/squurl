// `just notices`: the third-party notices of what Squurl ships, from the bundlers' own module
// lists (apps/mac-ui, apps/extension, apps/site) and the Swift packages in native/Package.resolved.
// Writes THIRD-PARTY-NOTICES.md and THIRD-PARTY-NOTICES.json. `--check` writes nothing and fails
// when they are stale or a license is not allowed.
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  licenseProblems,
  mergePackages,
  normalizeText,
  renderJson,
  renderMarkdown,
  staleReport,
  staleReviewed,
} from "./notices-lib.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = (p) => readFileSync(join(ROOT, p), "utf8");
const readJson = (p) => JSON.parse(read(p));

/** The npm package a module path belongs to: the last `node_modules/` segment decides. */
function packageDirOf(id) {
  const at = id.lastIndexOf("/node_modules/");
  const rest = id.slice(at + "/node_modules/".length).split("/");
  const n = rest[0].startsWith("@") ? 2 : 1;
  return id.slice(0, at + "/node_modules/".length) + rest.slice(0, n).join("/");
}

function npmPackage(dir) {
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  const file = readdirSync(dir).find((f) => /^(licen[sc]e|copying)(\.|$)/i.test(f));
  // A package that ships no license file has its upstream text committed in scripts/notices/npm.
  const committed = readJson("scripts/notices/npm/texts.json")[pkg.name];
  if (!file && !committed) {
    throw new Error(
      `${pkg.name} ${pkg.version} has no license file: commit its text, see scripts/notices/npm/texts.json`,
    );
  }
  const license =
    typeof pkg.license === "string" ? pkg.license : (pkg.license?.type ?? pkg.licenses?.[0]?.type);
  return {
    name: pkg.name,
    version: pkg.version,
    license,
    text: normalizeText(
      file ? readFileSync(join(dir, file), "utf8") : read(`scripts/notices/npm/${committed}`),
    ),
  };
}

function npmBundles(outDir) {
  const lists = {};
  for (const bundle of ["app", "extension", "site"]) {
    const ids = JSON.parse(readFileSync(join(outDir, `${bundle}.json`), "utf8"));
    const dirs = new Set(ids.map((id) => packageDirOf(realpathSync(id))));
    lists[bundle] = [...dirs].map(npmPackage);
  }
  return lists;
}

function runBuilds(outDir) {
  const env = { ...process.env, SQUURL_NOTICES_OUT: outDir };
  const run = (cwd, args) =>
    execFileSync("pnpm", ["exec", ...args], { cwd: join(ROOT, cwd), env, stdio: "pipe" });
  const scratch = mkdtempSync(join(tmpdir(), "squurl-notices-build-"));
  try {
    run("apps/mac-ui", ["vite", "build", "--outDir", join(scratch, "mac-ui")]);
    run("apps/site", ["vite", "build", "--outDir", join(scratch, "site")]);
    run("apps/extension", ["wxt", "build", "--mode", "production"]);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

function swiftPackages() {
  const resolved = JSON.parse(read("native/Package.resolved"));
  const known = readJson("scripts/notices/swift/packages.json");
  return resolved.pins.map((pin) => {
    const entry = known[pin.identity];
    if (!entry) {
      throw new Error(
        `Swift package ${pin.identity} is new: add its license text and an entry in scripts/notices/swift/packages.json`,
      );
    }
    return {
      name: entry.name,
      version: pin.state.version,
      license: entry.license,
      text: normalizeText(read(`scripts/notices/swift/${entry.file}`)),
    };
  });
}

function main() {
  const check = process.argv.includes("--check");
  const outDir = mkdtempSync(join(tmpdir(), "squurl-notices-"));
  try {
    runBuilds(outDir);
    const npm = npmBundles(outDir);
    const swift = swiftPackages();
    const packages = mergePackages({ ...npm, app: [...npm.app, ...swift] });
    const reviewed = readJson("scripts/notices/reviewed.json").reviewed;
    const problems = [...licenseProblems(packages, reviewed), ...staleReviewed(packages, reviewed)];
    if (problems.length) {
      for (const p of problems) console.error(p);
      process.exit(1);
    }
    const files = [
      { path: "THIRD-PARTY-NOTICES.md", wanted: renderMarkdown(packages) },
      { path: "THIRD-PARTY-NOTICES.json", wanted: renderJson(packages) },
    ].map((f) => ({
      ...f,
      actual: existsSync(join(ROOT, f.path)) ? read(f.path) : null,
    }));
    if (check) {
      const report = staleReport(files);
      if (report.length) {
        for (const line of report) console.error(line);
        process.exit(1);
      }
      console.error(`notices: up to date (${packages.length} packages)`);
      return;
    }
    for (const f of files) writeFileSync(join(ROOT, f.path), f.wanted);
    console.error(`notices: wrote ${packages.length} packages`);
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
}

main();
