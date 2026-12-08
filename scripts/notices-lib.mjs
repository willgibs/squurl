// The pure parts of `just notices` and the provenance check: license classification, the
// reviewed list, the notices' text and the stale report, and the provenance matcher.

export const ALLOWED = [
  "MIT",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "Apache-2.0",
  "ISC",
  "0BSD",
  "OFL-1.1",
];

export const NOTICES_SENTENCE =
  "Squurl is built with these libraries and uses each under the license shown.";

/**
 * Whether a declared license passes: exactly one of the allowed SPDX ids, nothing else. An
 * expression ("MIT OR GPL-3.0"), "SEE LICENSE IN …", a missing field or any other spelling fails
 * and goes to the reviewed list by hand.
 */
export function licenseAllowed(license) {
  return typeof license === "string" && ALLOWED.includes(license);
}

/** One line of plain text: control characters become spaces, so a field cannot add lines. */
export function oneLine(value) {
  return String(value ?? "").replace(/[\p{Cc}\u2028\u2029]/gu, " ");
}

/** Problems with the gate: every package whose license fails and is not on the reviewed list. */
export function licenseProblems(packages, reviewed = []) {
  return packages
    .filter((p) => !licenseAllowed(p.license))
    .filter((p) => !reviewed.some((r) => r.name === p.name && r.license === p.license))
    .map(
      (p) =>
        `license: ${oneLine(p.name)} is under ${p.license ? oneLine(p.license) : "no declared license"}, which is not on the allowed list`,
    );
}

/** Reviewed entries that no longer match a shipped package (renamed, removed or relicensed). */
export function staleReviewed(packages, reviewed = []) {
  return reviewed
    .filter((r) => !packages.some((p) => p.name === r.name && p.license === r.license))
    .map(
      (r) =>
        `reviewed: ${oneLine(r.name)} (${oneLine(r.license)}) no longer matches a shipped package`,
    );
}

const byName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

/** Merge per-bundle package lists into one list, sorted by name, each with its `usedBy`. */
export function mergePackages(lists) {
  const map = new Map();
  for (const [bundle, packages] of Object.entries(lists)) {
    for (const p of packages) {
      const key = `${p.name}@${p.version}`;
      const have = map.get(key) ?? { ...p, usedBy: [] };
      if (!have.usedBy.includes(bundle)) have.usedBy.push(bundle);
      map.set(key, have);
    }
  }
  const order = ["app", "extension", "site"];
  return [...map.values()]
    .map((p) => ({ ...p, usedBy: p.usedBy.sort((a, b) => order.indexOf(a) - order.indexOf(b)) }))
    .sort((a, b) => byName(a, b) || (a.version < b.version ? -1 : 1));
}

export function normalizeText(text) {
  return `${text
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+$/gm, "")
    .trim()}\n`;
}

export function renderJson(packages) {
  const out = {
    generated: "by just notices; carries no date",
    packages: packages.map(({ name, version, license, text, usedBy }) => ({
      name,
      version,
      license,
      text,
      usedBy,
    })),
  };
  return `${JSON.stringify(out, null, 2)}\n`;
}

export function renderMarkdown(packages) {
  const parts = [
    `${NOTICES_SENTENCE}\n`,
    "This file is made by `just notices` from what the app, the extension and the site ship.",
    "Do not edit it by hand.\n",
  ];
  for (const p of packages) {
    const text = p.text.trimEnd();
    // A fence longer than any run of tildes in the text, so no license text can close it.
    const longest = Math.max(3, ...(text.match(/~+/g) ?? []).map((run) => run.length));
    const fence = "~".repeat(longest + 1);
    parts.push(
      `## ${oneLine(p.name)} ${oneLine(p.version)}\n`,
      `License: ${oneLine(p.license)}. Used by: ${p.usedBy.join(", ")}.\n`,
      `${fence}text`,
      text,
      `${fence}\n`,
    );
  }
  return `${parts.join("\n")}\n`;
}

/** The lines the stale check prints, given each committed file's wanted and actual content. */
export function staleReport(files) {
  const stale = files.filter((f) => f.actual !== f.wanted);
  if (!stale.length) return [];
  return [
    ...stale.map((f) => `stale: ${f.path} differs from what the build ships`),
    "Run `just notices` and commit the result.",
  ];
}

// ---- provenance ----

const MEDIA = /\.(png|jpe?g|gif|webp|avif|heic|svg|ico|icns|mp4|mov|webm|m4v|woff2?|ttf|otf)$/i;

/** A tracked picture, video or font that provenance must cover: not a baseline or a snapshot. */
export function needsProvenance(path) {
  if (!MEDIA.test(path)) return false;
  if (path.startsWith("apps/workbench/baselines/")) return false;
  if (path.split("/").some((seg) => seg.endsWith("-snapshots"))) return false;
  return true;
}

function globToRegExp(glob) {
  const esc = glob.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*");
  return new RegExp(`^${esc}$`);
}

/** Paths named in backticks in PROVENANCE.md (a `*` stands for part of one file name). */
export function provenancePatterns(markdown) {
  return [...markdown.matchAll(/`([^`\s]+)`/g)].map((m) => m[1]).filter((s) => s.includes("."));
}

/** Tracked files that need a line and have none. */
export function missingProvenance(trackedPaths, markdown) {
  const patterns = provenancePatterns(markdown).map(globToRegExp);
  return trackedPaths.filter(needsProvenance).filter((p) => !patterns.some((re) => re.test(p)));
}
