// `node packages/api/codegen/main.ts` writes every generated file; `--check` writes nothing and
// exits 1 on drift. Pure Node (no Swift), so the drift check runs on Linux CI.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import * as src from "../src/index.ts";
import { commands, NAMESPACES, nameOf, schemasByName } from "../src/index.ts";
import { bundle, commandSchemas, stable } from "./bundle.ts";
import { buildIR } from "./ir.ts";
import { SwiftEmitter } from "./swift.ts";
import { TS_HEADER, TsEmitter } from "./typescript.ts";

/** The repository root. */
export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const API = "packages/api/generated";
const SWIFT = "native/Sources/SquurlModels/Generated";
const SWIFT_TESTS = "native/Tests/SquurlModelsTests/Generated";
/** Directories the generator owns completely: any file in them it did not produce is drift. */
const OWNED = [API, SWIFT, SWIFT_TESTS];

const json = (v: unknown): string => `${JSON.stringify(stable(v), null, 2)}\n`;

/** Type names the round trip covers: standalone objects, unions and tuples, plus envelopes. */
export function roundTripTypes(): { type: string; swift: string }[] {
  const ir = buildIR(bundle().$defs);
  const standalone = [...ir.defs.values()].filter(
    (d) =>
      (d.kind === "object" || d.kind === "union" || d.kind === "tuple") &&
      !(d.kind === "object" && d.variantOf) &&
      !ir.generics.get(d.name)?.length,
  );
  return [
    ...standalone.map((d) => ({ type: d.name, swift: `API.${d.name}` })),
    ...commands.flatMap((c) => [
      {
        type: `request:${c.name}`,
        swift: `API.RequestEnvelope<API.${nameOf(c.params)}>`,
      },
      {
        type: `response:${c.name}`,
        swift: `API.ResponseEnvelope<API.${nameOf(c.result)}>`,
      },
    ]),
  ];
}

export function render(): Map<string, string> {
  const b = bundle();
  const ir = buildIR(b.$defs);
  if (schemasByName.size !== ir.defs.size) {
    throw new Error(`registry has ${schemasByName.size} names but the IR has ${ir.defs.size}`);
  }
  const swift = new SwiftEmitter(ir);
  const ts = new TsEmitter(ir);
  const files = new Map<string, string>();

  files.set(`${API}/json-schema/api.schema.json`, json(b));
  for (const [name, s] of Object.entries(commandSchemas())) {
    files.set(`${API}/json-schema/commands/${name}.params.json`, json(s.params));
    files.set(`${API}/json-schema/commands/${name}.result.json`, json(s.result));
  }
  files.set(`${API}/types.gen.ts`, ts.types());
  files.set(`${API}/commands.gen.ts`, ts.commands(commands, nameOf, NAMESPACES));

  // Compile-time proof that each generated TS type equals z.infer of its schema.
  const exported = new Set(Object.keys(src));
  const checkable = [...ir.defs.values()].filter(
    (d) => d.kind !== "generic" && exported.has(d.name) && !ir.generics.get(d.name)?.length,
  );
  files.set(
    `${API}/zod-parity.gen.ts`,
    `${TS_HEADER}// Fails to type-check if a generated type and z.infer of its schema ever disagree.
import type { z } from "zod";
import type * as S from "../src/index.ts";
import type * as T from "./types.gen.ts";

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
export type Assert<X extends true> = X;

${checkable.map((d) => `export type ${d.name}Ok = Assert<Same<T.${d.name}, z.infer<typeof S.${d.name}>>>;`).join("\n")}
`,
  );

  files.set(`${SWIFT}/APIRuntime.gen.swift`, swift.runtime());
  const models = swift.models();
  files.set(`${SWIFT}/Models.gen.swift`, models);
  files.set(
    `${SWIFT}/Commands.gen.swift`,
    swift.commands(
      commands,
      nameOf,
      {
        maxRequestBytes: src.MAX_REQUEST_BYTES,
        maxJSONDepth: src.MAX_JSON_DEPTH,
        urlFetchMaxBytes: src.URL_FETCH_MAX_BYTES,
        urlFetchTimeoutMs: src.URL_FETCH_TIMEOUT_MS,
        urlFetchMaxRedirects: src.URL_FETCH_MAX_REDIRECTS,
        trashDaysBeforeDeletion: src.TRASH_DAYS_BEFORE_DELETION,
        activityKeepDays: src.ACTIVITY_KEEP_DAYS,
        watchedExtensions: src.WATCHED_EXTENSIONS,
        moveFilesMax: src.MOVE_FILES_MAX,
        moveNamesMax: src.MOVE_NAMES_MAX,
        moveWholeMax: src.MOVE_WHOLE_MAX,
        collectionFileItemsMax: src.COLLECTION_FILE_ITEMS_MAX,
        collectionFileBytesMax: src.COLLECTION_FILE_BYTES_MAX,
        colorMatchMinShare: src.COLOR_MATCH_MIN_SHARE,
        colorMatchDistance: src.COLOR_MATCH_DISTANCE,
        libraryColorsMax: src.LIBRARY_COLORS_MAX,
        closestMax: src.CLOSEST_MAX,
        closestEnough: src.CLOSEST_ENOUGH,
        colorWords: src.COLOR_WORDS,
        fillerWords: src.FILLER_WORDS,
        unevenPlurals: src.UNEVEN_PLURALS,
        notPlurals: src.NOT_PLURALS,
        sheetItemsMax: src.SHEET_ITEMS_MAX,
        sheetSideDefault: src.SHEET_SIDE_DEFAULT,
        sheetNameMax: src.SHEET_NAME_MAX,
        boardNodesMax: src.BOARD_NODES_MAX,
        boardCoordMax: src.BOARD_COORD_MAX,
        boardTextMax: src.BOARD_TEXT_MAX,
        boardWordsMax: src.BOARD_WORDS_MAX,
        boardPreviewMax: src.BOARD_PREVIEW_MAX,
        boardEventNodesMax: src.BOARD_EVENT_NODES_MAX,
        boardBytesAtOnce: src.BOARD_BYTES_AT_ONCE,
        boardBytesPerDay: src.BOARD_BYTES_PER_DAY,
        boardPictureMaxSide: src.BOARD_PICTURE_MAX_SIDE,
        subjectsMax: src.SUBJECTS_MAX,
        subjectOutlineMax: src.SUBJECT_OUTLINE_MAX,
        boardPdfPagesMax: src.BOARD_PDF_PAGES_MAX,
        boardMovieSecondsMax: src.BOARD_MOVIE_SECONDS_MAX,
        linkPictureMaxSide: src.LINK_PICTURE_MAX_SIDE,
        linkPictureMaxBytes: Math.floor((src.LINK_PICTURE_MAX_BASE64 / 4) * 3),
        visitPageMaxBytes: src.VISIT_PAGE_MAX_BYTES,
        visitPictureMaxBytes: src.VISIT_PICTURE_MAX_BYTES,
        visitTimeoutMs: src.VISIT_TIMEOUT_MS,
        visitsAtOnce: src.VISITS_AT_ONCE,
        visitPictureMinSide: src.VISIT_PICTURE_MIN_SIDE,
        likePreviewSide: src.LIKE_PREVIEW_SIDE,
        likeFileMaxBytes: src.LIKE_FILE_MAX_BYTES,
        detailsMax: src.DETAILS_MAX,
        detailsWordsMax: src.DETAILS_WORDS_MAX,
        descriptionMax: src.DESCRIPTION_MAX,
        descriptionsMax: src.DESCRIPTIONS_MAX,
        descriptionsRemoveMax: src.DESCRIPTIONS_REMOVE_MAX,
        viewGetDefault: src.VIEW_GET_DEFAULT,
        savesRememberedMax: src.SAVES_REMEMBERED_MAX,
        runGapSeconds: src.RUN_GAP_SECONDS,
        runItemsMax: src.RUN_ITEMS_MAX,
        screenshotNames: src.SCREENSHOT_NAMES,
      },
      src.API_VERSION,
    ),
  );
  files.set(`${SWIFT_TESTS}/RoundTripRegistry.gen.swift`, swift.registry(roundTripTypes()));
  return files;
}

function listFiles(dir: string): string[] {
  const abs = join(ROOT, dir);
  if (!existsSync(abs)) return [];
  return readdirSync(abs, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => relative(ROOT, join(e.parentPath, e.name)));
}

function main(): void {
  const check = process.argv.includes("--check");
  const t0 = performance.now();
  const files = render();
  const stale = OWNED.flatMap(listFiles).filter((f) => !files.has(f));
  if (check) {
    const changed = [...files]
      .filter(([f, c]) => !existsSync(join(ROOT, f)) || readFileSync(join(ROOT, f), "utf8") !== c)
      .map(([f]) => f);
    if (changed.length || stale.length) {
      for (const f of changed) console.error(`drift: ${f} differs from what the schemas generate`);
      for (const f of stale) console.error(`drift: ${f} is not produced by the generator`);
      console.error("Run `just gen` and commit the result.");
      process.exit(1);
    }
    console.error(`api: no drift (${files.size} generated files match the schemas)`);
    return;
  }
  for (const f of stale) rmSync(join(ROOT, f));
  for (const [f, c] of files) {
    mkdirSync(dirname(join(ROOT, f)), { recursive: true });
    writeFileSync(join(ROOT, f), c);
  }
  const ms = (performance.now() - t0).toFixed(0);
  console.error(`api: wrote ${files.size} files from ${commands.length} commands in ${ms} ms`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
