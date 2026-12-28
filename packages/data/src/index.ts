/**
 * @squurl/data: the interface's data layer over a `CoreClient`. Framework-free; the app binds it
 * to React with `useSyncExternalStore`. Never imports a transport.
 */
export {
  type ActionResult,
  addTag,
  addToCollection,
  changeState,
  type DeleteResult,
  deleteForever,
  emptyTrash,
  PartialChangeError,
  removeFromCollection,
  removePicture,
  removeTag,
  type StateChange,
  setAuthor,
} from "./actions.ts";
export {
  ACTIVITY_PAGE,
  type ActivityApp,
  type ActivityBy,
  type ActivityChange,
  type ActivityOptions,
  type ActivitySession,
  type ActivitySnapshot,
  ActivityStore,
  type ActivityUndoTarget,
  READS_SHOWN_MS,
  undoKey,
  undoRefusal,
} from "./activity.ts";
export {
  AGENT_ROWS,
  type AgentAtWork,
  type AgentRow,
  AgentWatch,
  type AgentWatchOptions,
  type AgentWatchSnapshot,
} from "./agentWatch.ts";
export type { Place } from "./alike.ts";
export { BOARD_COVER_MOST, BOARDS_GAP_MS, type BoardsSnapshot, BoardsStore } from "./boards.ts";
export { type BrowsersSnapshot, BrowsersStore } from "./browsers.ts";
export { Calm } from "./calm.ts";
export { ALIKE_WITHIN, countWord, type NamedLine } from "./chain.ts";
export { tileOf } from "./clearGround.ts";
export { boardsOf, levelOf, setupText } from "./clientAccess.ts";
export {
  type ClientChange,
  type ClientsChanging,
  type ClientsSnapshot,
  ClientsStore,
  type ClientsStoreOptions,
  type ClientView,
  clientView,
  isAgentClient,
} from "./clients.ts";
export {
  type CollectionLine,
  type CollectionMark,
  CollectionMarks,
  type CollectionMarksSnapshot,
} from "./collectionMarks.ts";
export {
  type CollectionPicture,
  CollectionPictures,
  PICKS_MOST,
  PICTURES_GAP_MS,
  type Picks,
  standsFor,
} from "./collectionPictures.ts";
export {
  applyReorder,
  type CollectionPatch,
  type CollectionResult,
  coreOrder,
  createCollection,
  deleteCollection,
  hideCollection,
  isSiblingsChanged,
  moveCollection,
  type ReorderPlan,
  reorderCollections,
  reorderPlan,
  siblingIndex,
  siblingPlace,
  unhideCollection,
  updateCollection,
  withChildren,
} from "./collections.ts";
export { removeDescriptions } from "./descriptions.ts";
export { type FoldersSnapshot, FoldersStore } from "./folders.ts";
export { followItem } from "./followItem.ts";
export { holdsWords } from "./holdsWords.ts";
export {
  IMAGE_TEXTS_KEPT,
  type ImageTextState,
  ImageTextStore,
  type ImageTextValue,
  imageTextState,
  imageTextsOf,
} from "./imageText.ts";
export {
  type AddFilesOptions,
  type AddOptions,
  type AddReport,
  addFiles,
  addLinks,
  addPaths,
  type IngestFile,
  type IngestLink,
  mediaType,
  toBase64,
} from "./ingest.ts";
export { ItemRecords } from "./itemRecords.ts";
export { type FramePicture, type KeptFrame, keepFrame } from "./keepFrame.ts";
export { keptAsFile } from "./keptAsFile.ts";
export {
  type CollectionsChange,
  type ItemChange,
  type LibrarySnapshot,
  LibraryStore,
  type LibraryStoreOptions,
} from "./library.ts";
export { chunk, LIMITS } from "./limits.ts";
export { blank, PICTURE_KINDS, recognized } from "./markPick.ts";
export { MEDIA_TYPES } from "./mediaTypes.ts";
export { type PairingSnapshot, PairingStore } from "./pairing.ts";
export {
  type PairingLevel,
  type PairingRequestView,
  requestView,
  scopesFor,
} from "./pairingRequest.ts";
export {
  matchByName,
  type PaletteSaves,
  PaletteSearch,
  type PaletteSearchOptions,
  paletteText,
} from "./palette.ts";
export {
  affectsQuery,
  asksForClosest,
  ItemQuery,
  type ItemQueryOptions,
  type RowPage,
  type RowsListener,
  rowsOf,
  type ViewQuery,
  type ViewRow,
} from "./query.ts";
export {
  type Clock,
  nextReading,
  READING_INFO_GAP_MS,
  READING_NOTE_FROM,
  type ReadingProgress,
  systemClock,
} from "./reading.ts";
export {
  holdsOld,
  Rediscover,
  type RediscoverEnd,
  type RediscoverMemory,
  type RediscoverOptions,
  type RediscoverSave,
  type RediscoverSnapshot,
} from "./rediscover.ts";
export { type RediscoverKept, readKept } from "./rediscoverKept.ts";
export {
  SHELF_ITEMS,
  type Shelf,
  type ShelfEvents,
  ShelfStore,
} from "./shelves.ts";
export {
  hasPicture,
  LIKE_FIRST,
  LIKE_MOST,
  LIKE_STEP,
  type LikeAsk,
  type LikeEnd,
  likeEnd,
  SimilarQuery,
  sortRows,
} from "./similar.ts";
export {
  type NamedCollection,
  Sorting,
  type SortingSave,
  type SortingSnapshot,
} from "./sorting.ts";
export { type AgentClock, markWorking, WORKING_MS } from "./working.ts";

/** Stable query keys, one per Core API command and input. */
export function queryKey(command: string, input?: unknown): readonly unknown[] {
  return input === undefined ? [command] : [command, input];
}
export * from "./calendar.ts";
export * from "./conditions.ts";
export {
  addDays,
  type Day,
  dayOf,
  dayParts,
  dayText,
  isDay,
  type SearchClock,
  today,
} from "./days.ts";
export { ItemCount } from "./itemCount.ts";
export { SEARCH_PICKS_MOST, type SearchPicks } from "./markPick.ts";
export {
  type FoundWords,
  foundWords,
  MATCHES_MAX_IDS,
  PictureTextMatches,
  pictureTextOnly,
} from "./matches.ts";
export { type Later, MEDIA_MAX_IDS, MissingFiles } from "./missingFiles.ts";
export { withOptimisticCollections, withOptimisticRemoval } from "./optimistic.ts";
export {
  changeSearch,
  conditionsToKeep,
  deleteSearch,
  give,
  keepSearch,
  likeTitleOf,
  reorderSearches,
  type SearchChanged,
} from "./searchChanges.ts";
export {
  type Asked,
  askedBy,
  asksTheSame,
  chipsOf,
  type Given,
  given,
  goneFrom,
  isSearchID,
  isSearchShelf,
  type ShelfID,
  type Shelved,
} from "./searches.ts";
export { searchName } from "./searchName.ts";
export { type SearchPicture, SearchPictures } from "./searchPictures.ts";
export { type SearchQuery, searchQuery } from "./searchQuery.ts";
export { undo } from "./undo.ts";
