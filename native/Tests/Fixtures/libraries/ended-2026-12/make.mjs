// Writes this folder's fixture library through the real store, and ends the process that writes it
// in the middle of an add: `node native/Tests/Fixtures/libraries/ended-2026-12/make.mjs` after
// `swift build --package-path native --product squurl` (a debug build: `squurl rpc --stdio
// --library` is a development host). Nothing is downloaded. See README.md beside this file.
import { spawn, spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const repo = join(here, "../../../../..");
const squurl = process.env.SQUURL_BIN ?? join(repo, "native/.build/debug/squurl");
const target = join(here, "Fixture.squurllibrary");

/** One gray pixel, and a line after its end that makes each picture another file. */
const pixel = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR42mNoAAAAggCBd81ytgAAAABJRU5ErkJggg==",
  "base64",
);
const picture = (n) => ({
  kind: "data",
  mime: "image/png",
  base64: Buffer.concat([pixel, Buffer.from(`picture ${n}`)]).toString("base64"),
  title: `Picture ${n}`,
});

/** One `squurl rpc --stdio --library` process with an app session in it. */
async function host(library) {
  const child = spawn(squurl, ["rpc", "--stdio", "--library", library, "--fake-fetch"], {
    stdio: ["pipe", "pipe", "inherit"],
  });
  const waiting = new Map();
  let buffer = "";
  child.stdout.on("data", (data) => {
    buffer += data;
    for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      const verb = line.split(" ", 1)[0];
      const key = verb === "res" ? JSON.parse(line.slice(line.indexOf("{"))).id : verb;
      waiting.get(key)?.(line);
      waiting.delete(key);
    }
  });
  const ended = new Promise((resolve) => child.on("exit", resolve));
  const line = (key, text) =>
    new Promise((resolve) => {
      waiting.set(key, resolve);
      child.stdin.write(`${text}\n`);
    });
  const scopes = ["read", "add", "organize", "canvas", "settings", "destroy"];
  await line("opened", `open s ${JSON.stringify({ name: "Fixture", kind: "app", scopes })}`);
  let serial = 0;
  return {
    async call(command, params) {
      const id = `f-${++serial}`;
      const reply = await line(id, `req s ${JSON.stringify({ v: 1, id, command, params })}`);
      const envelope = JSON.parse(reply.slice(reply.indexOf("{")));
      if (envelope.status !== "ok") throw new Error(`${command}: ${reply}`);
      return envelope.result;
    },
    idle: () => line("idle", "idle s"),
    async close() {
      await line("closed", "close s");
      child.stdin.end();
      await ended;
    },
    async kill() {
      child.kill("SIGKILL");
      await ended;
    },
  };
}

const sql = (db, text) => {
  const run = spawnSync("sqlite3", [db, text], { encoding: "utf8" });
  if (run.status !== 0) throw new Error(run.stderr);
  return run.stdout.trim();
};
const lines = (text) => text.split("\n").filter(Boolean);

const work = mkdtempSync(join(tmpdir(), "squurl-fixture-"));
try {
  const whole = join(work, "Whole.squurllibrary");
  const core = await host(whole);
  const added = await core.call("items.add", {
    inputs: [
      picture(0),
      { kind: "url", url: "https://example.com/kilns", title: "Kilns and Clay" },
      { kind: "note", text: "Kept out of sight" },
      { kind: "url", url: "https://example.com/old", title: "An old page" },
    ],
  });
  const [, kiln, hidden, old] = added.outcomes.map((o) => o.id);
  await core.call("items.hide", { ids: [hidden] });
  await core.call("items.trash", { ids: [old] });
  await core.idle();
  await core.close();

  // The files have their names only for a moment before the commit: tried until it is met.
  const library = join(work, "Fixture.squurllibrary");
  const db = join(library, "squurl.db");
  let unfinished = [];
  for (let wait = 1; unfinished.length === 0; wait = (wait % 60) + 1) {
    rmSync(library, { recursive: true, force: true });
    cpSync(whole, library, { recursive: true });
    const ended = await host(library);
    void ended.call("items.add", { inputs: Array.from({ length: 24 }, (_, n) => picture(n + 1)) });
    await new Promise((resolve) => setTimeout(resolve, wait));
    await ended.kill();
    const there = new Set(
      readdirSync(join(library, "originals"), { recursive: true }).map((p) => `originals/${p}`),
    );
    const noted = lines(sql(db, "SELECT path FROM incoming ORDER BY path"));
    if (noted.length > 0 && noted.every((path) => there.has(path))) unfinished = noted;
  }
  // Which start of which Mac it was is nobody's concern.
  sql(db, "UPDATE incoming SET boot = 'the start it was made under'; PRAGMA wal_checkpoint(TRUNCATE);");
  const ids = (table) => lines(sql(db, `SELECT id FROM ${table} ORDER BY id`));
  const expected = {
    items: ids("items"),
    collections: [],
    tags: [],
    activity: ids("activity"),
    nested: {},
    trashed: [old],
    hidden: [hidden],
    search: { text: "kilns", finds: [kiln] },
    unfinished,
    migrations: lines(sql(db, "SELECT identifier FROM grdb_migrations ORDER BY rowid")),
  };
  for (const name of ["squurl.db-wal", "squurl.db-shm"]) rmSync(join(library, name), { force: true });
  rmSync(target, { recursive: true, force: true });
  renameSync(library, target);
  writeFileSync(join(here, "expected.json"), `${JSON.stringify(expected, null, 2)}\n`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
