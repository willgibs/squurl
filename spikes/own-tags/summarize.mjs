// Spike OT0: the findings' tables from own-tags' JSON lines. See docs/spikes/own-tags.md.
//   node summarize.mjs list <sample-set.json> <folder>     the curated files, in the set's order
//   node summarize.mjs tables <out.jsonl> <labels.txt> [word,list]   the tables, as Markdown
//   node summarize.mjs sheet <out.jsonl>                   every fifth picture, what it got at 0.5
//   node summarize.mjs judged <out.jsonl> <verdicts.txt>   the verdicts' shares per threshold
//   node summarize.mjs rule <out.jsonl> <verdicts.txt> <T|L> <threshold> <cap> [stop,list]
//   node summarize.mjs same <out.jsonl> <other.jsonl>      pictures whose labels or tags differ
// Verdict lines: `<position> <T|L> <name> <u|g|w>` (T a vocabulary tag, L a raw label; u right
// and useful, g right but too general, w wrong). Lines starting with # are ignored.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const [mode, first, second, ...rest] = process.argv.slice(2);
const thresholds = [0.5, 0.6, 0.7, 0.8, 0.9];
const kinds = { u: "right and useful", g: "right but too general", w: "wrong" };
const read = (path) => readFileSync(path, "utf8").split("\n").filter((l) => l && !l.startsWith("#"));
const pictures = (path) => read(path).map((line) => JSON.parse(line));
const at = (scores, t) => scores.filter((s) => s.confidence >= t);
const pct = (n, d) => (d ? `${Math.round((100 * n) / d)}%` : "-");
const two = (x) => x.toFixed(2);
const ms = (x) => `${Math.round(x)} ms`;
const median = (xs) => {
  const s = [...xs].sort((p, q) => p - q);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const tally = (keys) => {
  const m = new Map();
  for (const k of keys) m.set(k, (m.get(k) ?? 0) + 1);
  return [...m].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]));
};
const table = (head, rows) =>
  [head, head.map(() => "---"), ...rows].map((r) => `| ${r.join(" | ")} |`).join("\n");
const print = (...parts) => console.log(`${parts.join("\n")}\n`);
const bins = (counts) => [
  counts.filter((k) => k === 0).length,
  counts.filter((k) => k >= 1 && k <= 3).length,
  counts.filter((k) => k >= 4 && k <= 6).length,
  counts.filter((k) => k > 6).length,
];
const sampled = (all) => all.map((p, i) => ({ ...p, position: i + 1 })).filter((p) => p.position % 5 === 0);
const verdicts = (all, path) =>
  read(path).map((line) => {
    const [position, kind, name, v] = line.trim().split(/\s+/);
    const p = all[Number(position) - 1];
    const s = p && (kind === "T" ? p.tags : p.labels).find((x) => x.name === name);
    if (!s || !kinds[v]) throw new Error(`bad verdict line: ${line}`);
    return { position: Number(position), file: p.file, kind, name, confidence: s.confidence, v };
  });
const shares = (rows) => {
  const c = (v) => rows.filter((x) => x.v === v).length;
  return [rows.length, ...Object.keys(kinds).map((v) => `${c(v)} (${pct(c(v), rows.length)})`)];
};

if (mode === "list") {
  const set = JSON.parse(readFileSync(first, "utf8")).sort((x, y) => x.position - y.position);
  for (const item of set) {
    const name = ["thumbs", "thumbs-3"]
      .map((folder) => `${folder}/${item.number}.jpg`)
      .find((path) => existsSync(join(second, path)));
    if (!name) throw new Error(`no picture for number ${item.number}`);
    console.log(name);
  }
} else if (mode === "tables") {
  const all = pictures(first);
  const ok = all.filter((p) => !p.error);
  const evidence = new Map(read(second).map((l) => l.split("\t")).map(([l, w]) => [l, w ?? ""]));
  const words = new Set([...evidence.values()].flatMap((w) => w.split(",")).filter(Boolean));
  print(`${ok.length} pictures measured, ${all.length - ok.length} failed; ${evidence.size} labels, vocabulary: ${[...words].join(", ")}.`);
  const head = ["threshold", "0", "1 to 3", "4 to 6", "more than 6"];
  print("Vocabulary tags per picture (no cap):", table(head, thresholds.map((t) => [t, ...bins(ok.map((p) => at(p.tags, t).length))])));
  print("Raw labels per picture:", table(head, thresholds.map((t) => [t, ...bins(ok.map((p) => at(p.labels, t).length))])));
  print("As shipped:", table(["tags", "pictures"], tally(ok.map((p) => String(p.shipped.length)))));
  print("Tags at 0.7:", table(["tag", "pictures"], tally(ok.flatMap((p) => at(p.tags, 0.7).map((s) => s.name)))));
  const labels07 = tally(ok.flatMap((p) => at(p.labels, 0.7).map((s) => s.name))).slice(0, 40);
  print("Raw labels at 0.7:", table(["label", "pictures", "maps to"], labels07.map(([l, n]) => [l, n, evidence.get(l) || "-"])));
  const dropped = (t) => tally(ok.flatMap((p) => at(p.labels, t).map((s) => s.name).filter((l) => !evidence.get(l))));
  const [d35, d7, d9] = [0.35, 0.7, 0.9].map((t) => new Map(dropped(t)));
  const ranked = dropped(0.5).sort((x, y) => y[1] - x[1] || d35.get(y[0]) - d35.get(x[0]) || x[0].localeCompare(y[0]));
  print("Dropped labels (by count at 0.5):", table(["label", "at 0.35", "at 0.5", "at 0.7", "at 0.9"], ranked.slice(0, 40).map(([l, n]) => [l, d35.get(l), n, d7.get(l) ?? 0, d9.get(l) ?? 0])));
  const warm = ok.slice(1);
  const slowest = warm.reduce((x, y) => (y.loadMs + y.classifyMs > x.loadMs + x.classifyMs ? y : x));
  print("Time:", table(["", "classify", "load and classify"], [
    ["first picture (model loads)", ms(ok[0].classifyMs), ms(ok[0].loadMs + ok[0].classifyMs)],
    ["median of the rest", ms(median(warm.map((p) => p.classifyMs))), ms(median(warm.map((p) => p.loadMs + p.classifyMs)))],
    [`slowest of the rest (${slowest.file})`, ms(slowest.classifyMs), ms(slowest.loadMs + slowest.classifyMs)],
  ]));
  const wanted = (rest[0] ?? "").split(",").filter(Boolean);
  // Every label the classifier can give (labels.txt), not only those seen in the run.
  print("Designer words:", table(["word", "vocabulary word", "pictures with the tag at 0.5", "classifier labels containing it", "pictures with one at 0.5"], wanted.map((w) => {
    const hits = [...evidence.keys()].filter((l) => l.includes(w));
    const n = ok.filter((p) => at(p.labels, 0.5).some((s) => hits.includes(s.name))).length;
    const tagged = words.has(w) ? ok.filter((p) => at(p.tags, 0.5).some((s) => s.name === w)).length : "-";
    return [w, words.has(w) ? "yes" : "no", tagged, hits.join(", ") || "none", n];
  })));
} else if (mode === "sheet") {
  const show = (scores) => at(scores, 0.5).map((s) => `${s.name} ${two(s.confidence)}`).join(", ") || "-";
  for (const p of sampled(pictures(first))) console.log(`${p.position} ${p.file} | T: ${show(p.tags)} | L: ${show(p.labels)}`);
} else if (mode === "judged") {
  const all = pictures(first);
  const rows = verdicts(all, second);
  const missing = sampled(all).flatMap((p) =>
    [["T", p.tags], ["L", p.labels]].flatMap(([kind, list]) =>
      at(list, 0.5).filter((s) => !rows.some((r) => r.position === p.position && r.kind === kind && r.name === s.name)).map((s) => `${p.position} ${kind} ${s.name}`)));
  const bare = (t) => sampled(all).filter((p) => !at(p.tags, t).length).length;
  print(`${rows.length} verdicts on ${sampled(all).length} pictures; missing: ${missing.length} ${missing.join("; ")}`,
    `sample pictures with no tag: ${thresholds.map((t) => `${bare(t)} at ${t}`).join(", ")}`);
  const head = ["threshold", "judged", ...Object.values(kinds)];
  for (const [kind, title] of [["T", "Vocabulary tags"], ["L", "Raw labels"]]) {
    print(`${title}:`, table(head, thresholds.map((t) => [t, ...shares(rows.filter((r) => r.kind === kind && r.confidence >= t))])));
    for (const v of Object.keys(kinds)) {
      print(`${title}, ${kinds[v]}:`, rows.filter((r) => r.kind === kind && r.v === v).map((r) => `${r.file} ${r.name} ${two(r.confidence)}`).join("; "));
    }
  }
} else if (mode === "rule") {
  const all = pictures(first);
  const rows = verdicts(all, second);
  const [kind, threshold, cap, stop = ""] = rest;
  const stopped = new Set(stop.split(",").filter(Boolean));
  const apply = (p) => at(kind === "T" ? p.tags : p.labels, Number(threshold)).filter((s) => !stopped.has(s.name)).slice(0, Number(cap));
  const counts = all.map((p) => apply(p).length);
  const found = sampled(all).flatMap((p) => apply(p).map((s) => rows.find((r) => r.position === p.position && r.kind === kind && r.name === s.name)));
  const kept = found.filter(Boolean);
  print(`rule ${kind} >= ${threshold}, at most ${cap}, stop: ${stop || "none"}`,
    table(["pictures", "0", "1 to 3", "4 to 6", "more than 6", "tags in all", "sample: not judged", "judged", ...Object.values(kinds)],
      [[all.length, ...bins(counts), counts.reduce((a, b) => a + b, 0), found.length - kept.length, ...shares(kept)]]),
    tally(all.flatMap((p) => apply(p).map((s) => s.name))).slice(0, 15).map(([n, c]) => `${n} ${c}`).join(", "));
} else if (mode === "same") {
  const [x, y] = [pictures(first), pictures(second)];
  const key = (p) => JSON.stringify([p.file, p.labels, p.tags, p.shipped, p.error]);
  const differ = x.filter((p, i) => key(p) !== key(y[i] ?? {}));
  print(`${x.length} and ${y.length} pictures; ${differ.length} differ: ${differ.map((p) => p.file).join(", ")}`);
} else {
  console.error("usage: see the top of summarize.mjs");
  process.exit(2);
}
