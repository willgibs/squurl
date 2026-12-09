// Writes this folder's fixture library through the real store and ingest, as the main branch of
// December 2026 writes one: `node native/Tests/Fixtures/libraries/main-2026-12/make.mjs` after
// `swift build --package-path native --product squurl` (a debug build: `squurl rpc --stdio
// --library` is a development host). Everything is drawn here or is the project's own sample
// video; nothing is downloaded. See README.md beside this file.
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const here = fileURLToPath(new URL(".", import.meta.url));
const repo = join(here, "../../../../..");
const squurl = process.env.SQUURL_BIN ?? join(repo, "native/.build/debug/squurl");
const video = join(repo, "apps/workbench/src/shell/media/dusk.mp4");
const target = join(here, "Fixture.squurllibrary");

/** A small PNG, a diagonal blend of two colors. */
function png(size, [r1, g1, b1], [r2, g2, b2]) {
  const rows = [];
  for (let y = 0; y < size; y++) {
    const row = [0];
    for (let x = 0; x < size; x++) {
      const t = (x + y) / (2 * size - 2);
      row.push(r1 + (r2 - r1) * t, g1 + (g2 - g1) * t, b1 + (b2 - b1) * t);
    }
    rows.push(...row.map(Math.round));
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([length, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.from(rows))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** One `squurl rpc --stdio --library` process and one app session in it. */
function host(library) {
  const child = spawn(squurl, ["rpc", "--stdio", "--library", library, "--fake-fetch"], {
    stdio: ["pipe", "pipe", "inherit"],
  });
  // Lines are `<verb> <session> <body>`; events (`evt`) are not waited for.
  const waiting = new Map();
  let buffer = "";
  child.stdout.on("data", (data) => {
    buffer += data;
    let end = buffer.indexOf("\n");
    while (end >= 0) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      const verb = line.split(" ", 1)[0];
      const body = line.slice(line.indexOf("{"));
      const key = verb === "res" ? JSON.parse(body).id : verb === "failed" ? "opened" : verb;
      waiting.get(key)?.(line);
      waiting.delete(key);
      end = buffer.indexOf("\n");
    }
  });
  const line = (key, text) =>
    new Promise((resolve) => {
      waiting.set(key, resolve);
      child.stdin.write(`${text}\n`);
    });
  let serial = 0;
  return {
    async open() {
      const scopes = ["read", "add", "organize", "canvas", "settings", "destroy"];
      const reply = await line("opened", `open s ${JSON.stringify({ name: "Fixture", kind: "app", scopes })}`);
      if (!reply.startsWith("opened")) throw new Error(reply);
    },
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
      await new Promise((resolve) => child.on("exit", resolve));
    },
  };
}

const sql = (db, text) => {
  const run = spawnSync("sqlite3", [db, text], { encoding: "utf8" });
  if (run.status !== 0) throw new Error(run.stderr);
  return run.stdout.trim();
};

const work = mkdtempSync(join(tmpdir(), "squurl-fixture-"));
try {
  const library = join(work, "Fixture.squurllibrary");
  const core = host(library);
  await core.open();
  const data = (mime, bytes, title) => ({ kind: "data", mime, base64: bytes.toString("base64"), title });
  const added = await core.call("items.add", {
    inputs: [
      data("image/png", png(48, [214, 92, 64], [36, 52, 120]), "Riso poster"),
      data("image/png", png(32, [240, 220, 160], [30, 110, 90]), "Grain study"),
      data("video/mp4", readFileSync(video), "Dusk"),
      { kind: "url", url: "https://example.com/archive", title: "Poster archive" },
      { kind: "note", text: "Kept out of sight" },
      { kind: "url", url: "https://example.com/old", title: "An old link" },
    ],
  });
  const [riso, grain, dusk, archive, note, old] = added.outcomes.map((o) => o.id);
  const posters = (await core.call("collections.create", { name: "Posters" })).collection.id;
  const swiss = (await core.call("collections.create", { name: "Swiss", parentId: posters })).collection.id;
  await core.call("collections.addItems", { id: posters, itemIds: [riso, dusk, archive] });
  await core.call("collections.addItems", { id: swiss, itemIds: [grain] });
  await core.call("tags.add", { name: "Riso", itemIds: [riso] });
  await core.call("tags.add", { name: "Grain", itemIds: [riso, grain] });
  await core.call("tags.add", { name: "Motion", itemIds: [dusk] });
  await core.call("items.hide", { ids: [note] });
  await core.call("items.trash", { ids: [old] });
  await core.idle();
  await core.close();

  const db = join(library, "squurl.db");
  sql(db, "VACUUM; PRAGMA wal_checkpoint(TRUNCATE);");
  const ids = (table) => sql(db, `SELECT id FROM ${table} ORDER BY id`).split("\n").filter(Boolean);
  const expected = {
    items: ids("items"),
    collections: ids("collections"),
    tags: ids("tags"),
    activity: ids("activity"),
    nested: { [swiss]: posters },
    trashed: [old],
    hidden: [note],
    search: { text: "riso", finds: [riso] },
    migrations: sql(db, "SELECT identifier FROM grdb_migrations ORDER BY rowid").split("\n"),
  };
  // Checkpointed and empty, so the database alone is the library (SQLite makes them again).
  for (const name of ["squurl.db-wal", "squurl.db-shm"]) rmSync(join(library, name), { force: true });
  writeFileSync(join(library, "..", "expected.json.tmp"), `${JSON.stringify(expected, null, 2)}\n`);
  rmSync(target, { recursive: true, force: true });
  renameSync(library, target);
  renameSync(join(work, "expected.json.tmp"), join(here, "expected.json"));
} finally {
  rmSync(work, { recursive: true, force: true });
}
