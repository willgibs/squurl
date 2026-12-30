/**
 * @squurl/data: the interface's data layer over a `CoreClient`. Framework-free; the app binds it
 * to React with `useSyncExternalStore`. Never imports a transport.
 */
export {
  type ActionResult,
  addTag,
  addToCollection,
  changeState,
  deleteForever,
  emptyTrash,
  PartialChangeError,
  removeFromCollection,
  removePicture,
  removeTag,
  setAuthor,
} from "./actions.ts";
export {
  type ActivityChange,
  type ActivityOptions,
  type ActivitySession,
  type ActivitySnapshot,
  ActivityStore,
  READS_SHOWN_MS,
  undoKey,
  undoRefusal,
} from "./activity.ts";
export { AGENT_ROWS, type AgentAtWork, AgentWatch, type AgentWatchSnapshot } from "./agentWatch.ts";

export { BOARD_COVER_MOST, BOARDS_GAP_MS, type BoardsSnapshot, BoardsStore } from "./boards.ts";
export { type BrowsersSnapshot, BrowsersStore } from "./browsers.ts";
export { Calm } from "./calm.ts";
export { ALIKE_WITHIN, countWord, type NamedLine } from "./chain.ts";
export { tileOf } from "./clearGround.ts";
export { boardsOf, levelOf, setupText } from "./clientAccess.ts";
export { type ClientsSnapshot, ClientsStore, isAgentClient } from "./clients.ts";
export {
  type CollectionLine,
  type CollectionMark,
  CollectionMarks,
  type CollectionMarksSnapshot,
} from "./collectionMarks.ts";
export {
  CollectionPictures,
  PICKS_MOST,
  PICTURES_GAP_MS,
  type Picks,
} from "./collectionPictures.ts";
export {
  applyReorder,
  coreOrder,
  createCollection,
  deleteCollection,
  hideCollection,
  isSiblingsChanged,
  moveCollection,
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

export {
  IMAGE_TEXTS_KEPT,
  ImageTextStore,
  type ImageTextValue,
  imageTextState,
  imageTextsOf,
} from "./imageText.ts";
export {
  type AddReport,
  addFiles,
  addLinks,
  addPaths,
  type IngestFile,
  type IngestLink,
  toBase64,
} from "./ingest.ts";
export { ItemRecords } from "./itemRecords.ts";
export { type FramePicture, keepFrame } from "./keepFrame.ts";
export { keptAsFile } from "./keptAsFile.ts";
export {
  type ItemChange,
  type LibrarySnapshot,
  LibraryStore,
  type LibraryStoreOptions,
} from "./library.ts";
export { chunk, LIMITS } from "./limits.ts";
export { blank, PICTURE_KINDS, recognized } from "./markPick.ts";
export { MEDIA_TYPES } from "./mediaTypes.ts";
export { matchByName } from "./names.ts";
export { type PairingSnapshot, PairingStore } from "./pairing.ts";
export { type PairingLevel, scopesFor } from "./pairingRequest.ts";
export { type PaletteSaves, PaletteSearch, paletteText } from "./palette.ts";
export {
  affectsQuery,
  asksForClosest,
  ItemQuery,
  rowsOf,
  type ViewQuery,
  type ViewRow,
} from "./query.ts";
export {
  type Clock,
  nextReading,
  READING_INFO_GAP_MS,
  type ReadingProgress,
  systemClock,
} from "./reading.ts";
export {
  holdsOld,
  Rediscover,
  type RediscoverEnd,
  type RediscoverSave,
  type RediscoverSnapshot,
} from "./rediscover.ts";
export { type RediscoverKept, readKept } from "./rediscoverKept.ts";
export { SHELF_ITEMS, type Shelf, ShelfStore } from "./shelves.ts";
export {
  hasPicture,
  LIKE_FIRST,
  type LikeAsk,
  type LikeEnd,
  likeEnd,
  SimilarQuery,
} from "./similar.ts";
export {
  type NamedCollection,
  Sorting,
  type SortingSave,
  type SortingSnapshot,
} from "./sorting.ts";
export { type AgentClock, WORKING_MS } from "./working.ts";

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
export { type FoundWords, PictureTextMatches, pictureTextOnly } from "./matches.ts";
export { type Later, MissingFiles } from "./missingFiles.ts";
export { withOptimisticCollections, withOptimisticRemoval } from "./optimistic.ts";
export {
  changeSearch,
  conditionsToKeep,
  deleteSearch,
  give,
  keepSearch,
  likeTitleOf,
  reorderSearches,
} from "./searchChanges.ts";
export {
  type Asked,
  askedBy,
  asksTheSame,
  type Given,
  given,
  goneFrom,
  isSearchID,
  isSearchShelf,
  type ShelfID,
  type Shelved,
} from "./searches.ts";
export { searchName } from "./searchName.ts";
export { SearchPictures } from "./searchPictures.ts";
export { searchQuery } from "./searchQuery.ts";
export { undo } from "./undo.ts";
