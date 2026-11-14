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
  type StateChange,
  undo,
} from "./actions.ts";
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
  type ItemChange,
  type LibrarySnapshot,
  LibraryStore,
  type LibraryStoreOptions,
} from "./library.ts";
export { chunk, LIMITS } from "./limits.ts";
export {
  type PairingLevel,
  type PairingSnapshot,
  PairingStore,
  scopesFor,
} from "./pairing.ts";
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
