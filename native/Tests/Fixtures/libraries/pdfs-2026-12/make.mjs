// Writes the three fixture libraries with PDFs in them, through the real store and ingest:
//   node native/Tests/Fixtures/libraries/pdfs-2026-12/make.mjs
// after `swift build --package-path native --product squurl` (a debug build: `squurl rpc --stdio
// --library` is a development host). SQUURL_BIN names another build of it, and the folder to write
// is the argument: `pdfs-unread-2026-12` was written that way by the last build that read no pages.
// For `reads-2026-12` one original is edited as another app would, and read anew by the build.
// For `details-2026-12` parts of the pictures are pointed at, by the app and by an agent.
// For `searches-2026-12` searches are kept, one of each condition there is.
// For `descriptions-2026-12` an agent says what pictures show, and the app corrects it.
// For `takes-2026-12` that too, and the board says what each of its pictures is for.
// For `hidden-2026-12` all of that, and one collection is hidden, with one inside it.
// Everything is drawn here; nothing is downloaded. See README.md beside this file.
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const here = fileURLToPath(new URL(".", import.meta.url));
const repo = join(here, "../../../../..");
const squurl = process.env.SQUURL_BIN ?? join(repo, "native/.build/debug/squurl");
const name = process.argv[2] ?? "pdfs-2026-12";
const folder = join(here, "..", name);
const target = join(folder, "Fixture.squurllibrary");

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

/** A plain PDF: [width, height, quarter turns, lines of text] for each page. */
function pdf(pages) {
  const objects = [
    "<</Type/Catalog/Pages 2 0 R>>",
    `<</Type/Pages/Kids[${pages.map((_, i) => `${4 + 2 * i} 0 R`).join(" ")}]/Count ${pages.length}>>`,
    "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
  ];
  for (const [width, height, turns, lines] of pages) {
    const words = lines.map((line) => `(${line}) Tj`).join(" T* ");
    const content = lines.length ? `BT /F 18 Tf 72 ${height - 90} Td 24 TL ${words} ET` : "";
    objects.push(
      `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${width} ${height}]/Rotate ${turns * 90}/Resources<</Font<</F 3 0 R>>>>/Contents ${objects.length + 2} 0 R>>`,
      `<</Length ${content.length}>>stream\n${content}\nendstream`,
    );
  }
  let file = "%PDF-1.4\n";
  const at = objects.map((object, i) => {
    const place = file.length;
    file += `${i + 1} 0 obj${object}endobj\n`;
    return place;
  });
  const table = file.length;
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const place of at) file += `${String(place).padStart(10, "0")} 00000 n \n`;
  file += `trailer<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${table}\n%%EOF\n`;
  return Buffer.from(file, "latin1").toString("base64");
}

/** One page behind a password, as PDFKit writes it (the mock and this script cannot encrypt). */
const LOCKED =
  "JVBERi0xLjYKJcTl8uXrp/Og0MTGCjMgMCBvYmoKPDwgL0ZpbHRlciAvRmxhdGVEZWNvZGUgL0xlbmd0aCAxMjggPj4Kc3RyZWFtCr4mwNcNynna/DNjZhwsIFstkmUJJc5LTFYuiAV5wqam3xhzYyM8LdLPboyB/ndm5Jr/DpNHLLpk/l6MvDu1W2d3m2PBocEsP7173o9ECHl8Uas3XE+MfDIpQjj+BD9T9pOP9wKI6AqGYDdw0B4LpfWsgD48YYMyOKh2Snys2qYiCmVuZHN0cmVhbQplbmRvYmoKMSAwIG9iago8PCAvVHlwZSAvUGFnZSAvUGFyZW50IDIgMCBSIC9SZXNvdXJjZXMgNCAwIFIgL0NvbnRlbnRzIDMgMCBSIC9NZWRpYUJveCBbMCAwIDYxMiA3OTJdCi9Sb3RhdGUgMCA+PgplbmRvYmoKNCAwIG9iago8PCAvUHJvY1NldCBbIC9QREYgL1RleHQgXSAvRm9udCA8PCAvVFQxIDUgMCBSID4+ID4+CmVuZG9iagoyIDAgb2JqCjw8IC9UeXBlIC9QYWdlcyAvTWVkaWFCb3ggWzAgMCA2MTIgNzkyXSAvQ291bnQgMSAvS2lkcyBbIDEgMCBSIF0gPj4KZW5kb2JqCjYgMCBvYmoKPDwgL1R5cGUgL0NhdGFsb2cgL1BhZ2VzIDIgMCBSIC9WZXJzaW9uIC8xLjYgPj4KZW5kb2JqCjcgMCBvYmoKPDwgL0NyZWF0aW9uRGF0ZSAovibA11wwMTXKedr8M2NmXDAzNCwgW3G2iiaiUsFVTvC9rlJcMDA3XDAxN/ZUfkZJidg9wUgmXDAwMlRfYVKHKQovUHJvZHVjZXIgKL4mwNdcMDE1ynna/DNjZlwwMzQsIFt2Nu5cMDI0wcfy8VPyxVdZZFwwMjLXXDAwMYtxQ4hN4Xftf1wpwniIwVwwMjBlQXw744mgay8vO8Aht6RcMDE2z+u23VwwMDaUZ57yv09QaJPT4ikKL01vZERhdGUgKL4mwNdcMDE1ynna/DNjZlwwMzQsIFtxtoomolLBVU7wva5SXDAwN1wwMTf2VH5GSYnYPcFIJlwwMDJUX2FShykKPj4KZW5kb2JqCjUgMCBvYmoKPDwgL1R5cGUgL0ZvbnQgL1N1YnR5cGUgL1RydWVUeXBlIC9CYXNlRm9udCAvQUFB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jZ4DmwjJDR4/9cFy0BZB0RMGhu+1rFXwJoEQYDruPVQUc/WV4Bh1z8MR7944IiTv88fdGelh6Hod/0pHaVrykdkkWg3HBpqTMgMih9IYSqlIDonVKUA9zopFaRJHJqg2Sd9HmR8iRIP+Y60AV44Wy5V6FJ7R2hFzwY8MxyD1CV9HlLIuoyPneernJ25JqLkenhIlm3MWQXdzczo0HO159e0Qcap7xqgknKbNjT4iHnimqSh3qmxz1Vu7YPoUk1QWeStYNjtW1mAa3bwQh/DogVrh8R12EPjEzIsWR5uxFRa0P+cvG6lKVQAkZyL7mVFK4tgsxOOh8He+knN1TODnwRk6I6TfqinQO8F/AUcpQ3nu7SIZ1apN8sAqrZ3ZqFmzwU+SXcW6hR/hCi7Ejs6slbfR2fSx5rqw/iSBEARCfmpfJkEhpXHzsDVO/KFhhH6ML/gJ27GiXygE2N1DghZ/7GZ858V6k2UC3X0UPZdvkRD8Vgj195WcEv0KZW5kc3RyZWFtCmVuZG9iagoxMCAwIG9iago8PCAvRmlsdGVyIC9TdGFuZGFyZCAvViA0IC9SIDQgL0xlbmd0aCAxMjggL0NGIDw8IC9TdGRDRiA8PCAvQXV0aEV2ZW50IC9Eb2NPcGVuCi9DRk0gL0FFU1YyIC9MZW5ndGggMTYgPj4gPj4gL1N0bUYgL1N0ZENGIC9TdHJGIC9TdGRDRiAvRW5jcnlwdE1ldGFkYXRhIHRydWUKL08gPDUzZWUzYWY2MTEyZjUyYWYxNmUxMTE5YWRlMGQ4MzI4ODJkNjhkYmNmNGNiNDMyNTM4MTQ1YzU3YTQxM2QwYzA+IC9VIDwyNzNiYmRiYzhiMTQ1ODNhNGQzYjRlYmE5MTYyZGY0MjAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwPgovUCAtNCA+PgplbmRvYmoKeHJlZgowIDExCjAwMDAwMDAwMDAgNjU1MzUgZiAKMDAwMDAwMDIyMiAwMDAwMCBuIAowMDAwMDAwNDA0IDAwMDAwIG4gCjAwMDAwMDAwMjIgMDAwMDAgbiAKMDAwMDAwMDMzNiAwMDAwMCBuIAowMDAwMDAwODQ0IDAwMDAwIG4gCjAwMDAwMDA0ODcgMDAwMDAgbiAKMDAwMDAwMDU1MCAwMDAwMCBuIAowMDAwMDAxMjEyIDAwMDAwIG4gCjAwMDAwMDE0NjAgMDAwMDAgbiAKMDAwMDAwNzU5NSAwMDAwMCBuIAp0cmFpbGVyCjw8IC9TaXplIDExIC9Sb290IDYgMCBSIC9FbmNyeXB0IDEwIDAgUiAvSW5mbyA3IDAgUiAvSUQgWyA8YmQyMDM2ZjJhYTUyOGNjODE5ZjY1Zjc4NmIyNzZmMjY+CjxiZDIwMzZmMmFhNTI4Y2M4MTlmNjVmNzg2YjI3NmYyNj4gXSA+PgpzdGFydHhyZWYKNzkxNwolJUVPRgo=";

/** One `squurl rpc --stdio --library` process; `s` is the app's session in it, `a` an agent's. */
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
    async open(
      session = "s",
      name = "Fixture",
      kind = "app",
      scopes = ["read", "add", "organize", "canvas", "settings", "destroy"],
    ) {
      const reply = await line("opened", `open ${session} ${JSON.stringify({ name, kind, scopes })}`);
      if (!reply.startsWith("opened")) throw new Error(reply);
    },
    async call(command, params, session = "s") {
      const id = `f-${++serial}`;
      const reply = await line(id, `req ${session} ${JSON.stringify({ v: 1, id, command, params })}`);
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
  const file = (fileName, base64) => ({ kind: "data", mime: "application/pdf", base64, fileName });
  const added = await core.call("items.add", {
    inputs: [
      { kind: "data", mime: "image/png", base64: png(48, [214, 92, 64], [36, 52, 120]).toString("base64"), title: "Riso poster" },
      link("kiln", "Kiln and Clay", png(64, [240, 220, 160], [30, 110, 90])),
      link("old", "An old page", png(40, [20, 30, 60], [200, 210, 230])),
      link("taken", "Its picture was taken away", png(56, [250, 120, 40], [90, 20, 80])),
      link("archive", "Poster archive"),
      { kind: "note", text: "Kept out of sight" },
      file("Brand book.pdf", pdf([
        [612, 792, 0, ["Orchard Press", "Brand book"]],
        [612, 792, 0, ["Colors: brick, kelp and straw"]],
        [595, 842, 1, ["A kelp poster on its side"]],
        [300, 300, 0, []],
      ])),
      file("One page.pdf", pdf([[842, 595, 0, ["Linen and loom"]]])),
      file("Offer.pdf", LOCKED),
    ],
  });
  const [riso, kiln, old, taken, archive, note, book, single, locked] = added.outcomes.map((o) => o.id);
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
  const replaced = [];
  if (name.startsWith("reads-")) {
    const originals = readdirSync(join(library, "originals"), { recursive: true });
    const original = originals.find((path) => path.includes(riso));
    writeFileSync(join(library, "originals", original), png(52, [30, 120, 70], [230, 200, 90]));
    const isRead = async () => {
      const [item] = (await core.call("items.get", { ids: [riso] })).items;
      return item.width === 52 && item.analysis === "done";
    };
    for (let n = 0; !(await isRead()); n++) {
      if (n === 300) throw new Error("the edited original was not read anew");
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    await core.idle();
    replaced.push({ id: riso, side: 52 });
  }
  let details;
  if (name.startsWith("details-")) {
    await core.open("a", "Curator", "agent", ["read", "organize"]);
    const point = (itemId, place, words, session) =>
      core.call("details.add", { itemId, place, words }, session);
    const corner = await point(riso, { x: 0.05, y: 0.1, width: 0.3, height: 0.25 }, "Where the brick begins");
    await point(riso, { x: 1 / 3, y: 0.5, width: 0.5, height: 0.5 });
    await point(riso, { x: 0.6, y: 0.6, width: 0.4, height: 0.4 }, "The deepest indigo of the sheet", "a");
    await point(book, { x: 0.1, y: 0.08, width: 0.6, height: 0.1, page: 2 }, "How the colors are named");
    await point(old, { x: 0, y: 0, width: 1, height: 0.5 }, "Kept in the Trash with its item");
    const undone = await point(riso, { x: 0, y: 0, width: 0.1, height: 0.1 }, "Pointed at by mistake");
    await core.call("history.undo", { target: { kind: "activity", id: undone.activityId } });
    await core.call("details.update", { id: corner.detail.id, words: "Where the brick begins to fade" });
    const removed = await core.call("details.remove", { id: corner.detail.id });
    const { items } = await core.call("items.get", { ids: [riso, book, old] });
    details = {
      kept: items.flatMap((item) => (item.details ?? []).map((detail) => ({ item: item.id, detail }))),
      search: { text: "indigo", finds: [riso] },
      // What was removed last, and the activity that gets it back.
      removed: { activity: removed.activityId, item: riso, detail: corner.detail.id, words: "Where the brick begins to fade" },
    };
  }
  let searches;
  if (name.startsWith("searches-")) {
    const keep = (named, conditions, more = {}) =>
      core.call("searches.create", { name: named, conditions, ...more });
    const { tag: clay } = await core.call("tags.add", { name: "Clay", itemIds: [kiln] });
    const { tag: loom } = await core.call("tags.add", { name: "Loom", itemIds: [single, note] });
    await keep("Clay in the studios", [{ type: "tag", id: clay.id }, { type: "collection", id: made }]);
    await keep("Brick posters, this year", [
      { type: "color", color: 0xc4553a, word: "red" },
      { type: "added", range: "this_year" },
    ], { words: "poster", sort: "newest" });
    await keep("Like Riso poster", [{ type: "like", id: riso }]);
    await keep("Untagged links in March", [
      { type: "untagged" },
      { type: "kinds", kinds: ["url", "post"] },
      { type: "dates", from: "2026-03-01", to: "2026-03-31" },
    ]);
    const { search: woven } = await keep("Woven", [{ type: "tag", id: loom.id }], { words: "linen" });
    const { search: brief } = await keep("Kept for a day", [], { words: "kiln" });
    const taken = await core.call("tags.delete", { id: loom.id });
    await core.call("searches.update", { id: brief.id, name: "Kept for a while" });
    const deleted = await core.call("searches.delete", { id: brief.id });
    const { searches: kept } = await core.call("searches.list", {});
    searches = {
      kept,
      gone: { id: woven.id, activity: taken.activityId },
      deleted: { id: brief.id, activity: deleted.activityId, name: "Kept for a while" },
    };
  }
  let descriptions;
  if (/^(descriptions|takes|hidden)-/.test(name)) {
    await core.open("a", "Curator", "agent", ["read", "organize"]);
    const say = async (session, ...said) => {
      const { outcomes, activityId } = await core.call(
        "descriptions.write",
        { language: "en", descriptions: said.map(([id, words]) => ({ id, words })) },
        session,
      );
      if (outcomes.some((o) => o.status !== "written" && o.status !== "removed"))
        throw new Error(JSON.stringify(outcomes));
      return activityId;
    };
    await say("a", [riso, "Bands of indigo over a brick red ground, printed on rough paper"],
      [kiln, "A page about a pottery studio with its oven"], [book, "A plain sheet of typewritten lines"]);
    await say("s", [kiln, "The studio where we bought the blue bowls"]);
    await say("s", [old, "Kept in the Trash with its item"]);
    // Taken away by the person: what the agent wrote is still under it.
    const removed = await say("s", [book, null]);
    const { items } = await core.call("items.get", { ids: [riso, kiln, old, book] });
    descriptions = {
      kept: items.flatMap(({ id, description }) => (description ? [{ item: id, description }] : [])),
      search: { text: "bowl", finds: [kiln] },
      // Only an agent's words under the person's have it.
      covered: "pottery",
      removed: { activity: removed, item: book, words: "A plain sheet of typewritten lines", word: "typewritten" },
    };
  }
  let undo;
  if (/^(takes|hidden)-/.test(name)) {
    const id = wall.board.id;
    const places = (await core.call("boards.get", { id })).nodes;
    const say = async (n, item) =>
      (await core.call("boards.applyOps", { id, ops: [{ op: "set", id: places[n].id, set: { item } }] })).activityId;
    const crop = { x: 0, y: 0, w: 0.5, h: 0.5 };
    await say(0, { take: { kinds: ["type", "color"], words: "how the numerals sit" } });
    await say(1, { crop, take: { kinds: ["not_this", "layout"] } });
    await say(2, { take: { kinds: [], words: "Only the mood of it" } });
    const { nodes } = await core.call("boards.get", { id });
    // Taken away last, and the crop stays: its undo gets back all three.
    undo = { activity: await say(1, { take: null }), board: id, nodes };
  }
  let unseen;
  if (name.startsWith("hidden-")) {
    const client = (await core.call("collections.create", { name: "Northlight" })).collection.id;
    const inside = (await core.call("collections.create", { name: "Campaign", parentId: client })).collection.id;
    // One that is in the studios too stays in sight; the other two go out of it.
    await core.call("collections.addItems", { id: client, itemIds: [single, archive] });
    await core.call("collections.addItems", { id: inside, itemIds: [locked] });
    const earlier = (await core.call("collections.create", { name: "First Round", parentId: client })).collection.id;
    const hid = await core.call("collections.hide", { id: client });
    // Deleted while it is out of sight, which the library notes.
    await core.call("collections.delete", { id: earlier });
    unseen = { activity: hid.activityId, collection: client, inside, gone: earlier, items: [single, locked], stays: archive };
  }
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
    nested: { [inner]: made, ...(unseen && { [unseen.inside]: unseen.collection }) },
    trashed: [old],
    hidden: [note],
    search: { text: "kiln", finds: [kiln] },
    boards,
    pages: [
      { id: kiln, side: 64 },
      { id: old, side: 40 },
    ],
    // How many pages each PDF has, none for the one behind a password, and a word on one of them.
    pdfs: [
      { id: book, count: 4, word: "straw", page: 2 },
      { id: single, count: 1, word: "loom", page: 1 },
      { id: locked, count: 0 },
    ],
    // The activity that took a picture away, and the link that gets it back.
    takenAway: { activity: removal.activityId, id: taken, side: 56 },
    // Originals that hold other content than they were saved with.
    ...(replaced.length && { replaced }),
    ...(details && { details }),
    ...(searches && { searches }),
    ...(descriptions && { descriptions }),
    ...(undo && { undo }),
    ...(unseen && { unseen }),
    migrations: sql(db, "SELECT identifier FROM grdb_migrations ORDER BY rowid").split("\n"),
  };
  // Checkpointed and empty, so the database alone is the library (SQLite makes them again).
  for (const name of ["squurl.db-wal", "squurl.db-shm"]) rmSync(join(library, name), { force: true });
  writeFileSync(join(library, "..", "expected.json.tmp"), `${JSON.stringify(expected, null, 2)}\n`);
  rmSync(target, { recursive: true, force: true });
  renameSync(library, target);
  renameSync(join(work, "expected.json.tmp"), join(folder, "expected.json"));
} finally {
  rmSync(work, { recursive: true, force: true });
}
