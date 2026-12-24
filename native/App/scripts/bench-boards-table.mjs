// The table of `just bench-boards`: medians of the rounds, with the lowest and highest in brackets.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const [what, file, memory] = process.argv.slice(2);
const lines = readFileSync(file, "utf8")
  .split("\n")
  .filter((l) => l.startsWith("boards\t"))
  .map((l) => l.split("\t"));

const sorted = (values) => values.filter((v) => v !== undefined).sort((a, b) => a - b);
const middle = (values) => sorted(values)[Math.floor((sorted(values).length - 1) / 2)];
/** 412 (398 to 466), or the number alone where the rounds agree. */
const cell = (values) => {
  const s = sorted(values);
  if (s.length === 0) return "-";
  const show = (v) => String(Math.abs(v) >= 100 ? Math.round(v) : v);
  const [low, high] = [show(s[0]), show(s.at(-1))];
  return low === high ? low : `${show(middle(s))} (${low} to ${high})`;
};
const table = (head, rows) => {
  const wide = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));
  const line = (r) => `| ${r.map((c, i) => c.padEnd(wide[i])).join(" | ")} |`;
  console.log([line(head), line(wide.map((w) => "-".repeat(w))), ...rows.map(line)].join("\n"));
  console.log();
};

for (const [, kind, key, value] of lines) if (kind === "fact") console.log(`${key}: ${value}`);
for (const [, kind, , load, json] of lines) {
  if (kind !== "still") continue;
  const s = JSON.parse(json);
  console.log(`a still page: ${s.fps} frames a second, longest ${s.longest} ms, load ${load}\n`);
}

const rounds = new Map();
for (const [, board, , load, json] of lines) {
  if (!json || board === "still") continue;
  if (!rounds.has(board)) rounds.set(board, []);
  rounds.get(board).push({ load: Number(load), ...JSON.parse(json) });
}
const of = (list, path) => cell(list.map((r) => path.split(".").reduce((v, k) => v?.[k], r)));

if (what === "feel") {
  const all = [...rounds];
  table(
    ["opening, ms", "something shows", "all has its place", "complete", "longest frame", "leaving", "load"],
    all.map(([board, r]) => [board, ...["first", "placed", "complete", "openLongest", "leave", "load"].map((k) => of(r, k))]),
  );
  const moves = { panAll: "all in view", panMany: "about 75", panNear: "at 100%", pinch: "zooming", drag50: "drag 50", dragAll: "drag all" };
  table(
    ["frames a second", ...Object.values(moves)],
    all.map(([board, r]) => [board, ...Object.keys(moves).map((k) => of(r, `${k}.fps`))]),
  );
  table(
    ["longest frame, ms", ...Object.values(moves)],
    all.map(([board, r]) => [board, ...Object.keys(moves).map((k) => of(r, `${k}.longest`))]),
  );
  table(
    ["answers, ms", "50: moves", "50: let go", "choose all", "all: moves", "all: let go", "chosen"],
    all.map(([board, r]) => [
      board,
      ...["drag50.answer", "drag50.landed", "chooseAll", "dragAll.answer", "dragAll.landed"].map((k) => of(r, k)),
      `${r[0].chosen}, ${r[0].chosenAll}`,
    ]),
  );
  const ways = { begin: "to the first", next: "the next three", last: "to the last", first: "and back", again: "there again" };
  table(
    ["presented: longest frame, ms", ...Object.values(ways), "load"],
    all.map(([board, r]) => [board, ...Object.keys(ways).map((k) => of(r, `show.${k}.longest`)), of(r, "load")]),
  );
} else if (what === "picture") {
  table(
    ["as a picture, s", "for an agent", "full size", "pixels", "load"],
    [...rounds].map(([board, r]) => [
      board,
      r[0].agentFailed ?? of(r, "agent"),
      r[0].fullFailed ?? of(r, "full"),
      `${r[0].agentPixels}, ${r[0].fullPixels}`,
      of(r, "load"),
    ]),
  );
} else if (existsSync(memory)) {
  const read = readdirSync(memory).map((key) => [
    key.split("."),
    Number.parseFloat(readFileSync(join(memory, key), "utf8")),
  ]);
  const boards = [...new Set(read.map(([[board]]) => board))];
  const rows = boards.flatMap((board) =>
    [...new Set(read.filter(([k]) => k[0] === board).map(([k]) => k[1]))].sort().map((round) => {
      const at = (name) => read.find(([k]) => k[0] === board && k[1] === round && k[2] === name)?.[1];
      const [before, open, left] = ["before", "open", "left"].map(at);
      const kept = Math.round((100 * (left - before)) / (open - before));
      return [`${board}, round ${round}`, before, open, left, `${kept}%`].map(String);
    }),
  );
  table(["memory, MB", "before", "open", "left", "kept of what it took"], rows);
}
