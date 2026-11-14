/**
 * @squurl/data: the interface's data layer over a `CoreClient`. Framework-free; the app binds it
 * to React with `useSyncExternalStore`. Never imports a transport.
 */
export {
  type ActionResult,
  addTag,
  addToCollection,
  changeState,
  PartialChangeError,
  removeFromCollection,
  type StateChange,
  undo,
} from "./actions.ts";
export {
  type ClientChange,
  type ClientsChanging,
  type ClientsSnapshot,
  ClientsStore,
  type ClientsStoreOptions,
  isAgentClient,
  levelOf,
  WORKING_MS,
} from "./clients.ts";
export {
  COVER_TILES,
  type CollectionPatch,
  type CollectionResult,
  type Covers,
  coreOrder,
  createCollection,
  deleteCollection,
  loadCovers,
  moveCollection,
  type PositionChange,
  reorderPlan,
  reorderPosition,
  siblingIndex,
  siblingPlace,
  updateCollection,
  withChildren,
} from "./collections.ts";
export {
  type AddFilesOptions,
  type AddReport,
  addFiles,
  addPaths,
  type IngestFile,
  mediaType,
  toBase64,
} from "./ingest.ts";
export {
  type CollectionsChange,
  type ItemChange,
  type LibrarySnapshot,
  LibraryStore,
  type LibraryStoreOptions,
  withOptimisticCollections,
} from "./library.ts";
export { chunk, LIMITS } from "./limits.ts";
export {
  type PairingLevel,
  type PairingSnapshot,
  PairingStore,
  scopesFor,
} from "./pairing.ts";
export {
  matchByName,
  type PaletteSaves,
  PaletteSearch,
  type PaletteSearchOptions,
  paletteText,
} from "./palette.ts";
export {
  affectsQuery,
  ItemQuery,
  type ItemQueryOptions,
  type RowPage,
  type RowsListener,
  type ViewQuery,
  withOptimisticRemoval,
} from "./query.ts";

/** Stable query keys, one per Core API command and input. */
export function queryKey(command: string, input?: unknown): readonly unknown[] {
  return input === undefined ? [command] : [command, input];
}
