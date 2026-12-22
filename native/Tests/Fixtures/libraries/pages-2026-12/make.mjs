// Writes this folder's fixture library through the real store and ingest, as the first build whose
// links carry a picture writes one: `node native/Tests/Fixtures/libraries/pages-2026-12/make.mjs`
// after `swift build --package-path native --product squurl` (a debug build: `squurl rpc --stdio
// --library` is a development host). Everything is drawn here; nothing is downloaded. See README.md
// beside this file.
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const here = fileURLToPath(new URL(".", import.meta.url));
const repo = join(here, "../../../../..");
const squurl = process.env.SQUURL_BIN ?? join(repo, "native/.build/debug/squurl");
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
  const link = (name, title, picture) => ({
    kind: "url",
    url: `https://example.com/${name}`,
    title,
    ...(picture && { picture: { base64: picture.toString("base64") } }),
  });
  const added = await core.call("items.add", {
    inputs: [
      { kind: "data", mime: "image/png", base64: png(48, [214, 92, 64], [36, 52, 120]).toString("base64"), title: "Riso poster" },
      link("kiln", "Kiln and Clay", png(64, [240, 220, 160], [30, 110, 90])),
      link("old", "An old page", png(40, [20, 30, 60], [200, 210, 230])),
      link("taken", "Its picture was taken away", png(56, [250, 120, 40], [90, 20, 80])),
      link("archive", "Poster archive"),
      { kind: "note", text: "Kept out of sight" },
    ],
  });
  const [riso, kiln, old, taken, archive, note] = added.outcomes.map((o) => o.id);
  const made = (await core.call("collections.create", { name: "Studios" })).collection.id;
  const inner = (await core.call("collections.create", { name: "Clay", parentId: made })).collection.id;
  await core.call("collections.addItems", { id: made, itemIds: [riso, archive] });
  await core.call("collections.addItems", { id: inner, itemIds: [kiln] });
  await core.call("tags.add", { name: "Clay", itemIds: [kiln, taken] });
  const wall = await core.call("boards.create", { name: "Studio pages", itemIds: [kiln, riso, taken] });
  await core.idle();
  const removal = await core.call("items.update", { id: taken, picture: null });
  await core.call("items.hide", { ids: [note] });
  await core.call("items.trash", { ids: [old] });
  await core.idle();
  const { board, nodes } = await core.call("boards.get", { id: wall.board.id });
  const boards = [{ id: board.id, name: board.name, trashed: false, nodes }];
  await core.close();

  const db = join(library, "squurl.db");
  sql(db, "VACUUM; PRAGMA wal_checkpoint(TRUNCATE);");
  const ids = (table) => sql(db, `SELECT id FROM ${table} ORDER BY id`).split("\n").filter(Boolean);
  const expected = {
    items: ids("items"),
    collections: ids("collections"),
    tags: ids("tags"),
    activity: ids("activity"),
    nested: { [inner]: made },
    trashed: [old],
    hidden: [note],
    search: { text: "kiln", finds: [kiln] },
    boards,
    pages: [
      { id: kiln, side: 64 },
      { id: old, side: 40 },
    ],
    // The activity that took a picture away, and the link that gets it back.
    takenAway: { activity: removal.activityId, id: taken, side: 56 },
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
