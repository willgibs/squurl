// What the host offers the interface besides the core. The Mac app fills it from the bridge's
// shell commands; a browser gets the safe fallbacks. The app never touches window.squurlBridge.
import type {
  AgentAppSetup,
  BoardBackground,
  BoardID,
  BoardLift,
  BoardMoviePace,
  BoardMovieShape,
  BoardPageBackground,
  BrowserId,
  CollectionID,
  CollectionsSaveFileResult,
  Item,
  ItemID,
  MoveID,
  NodeID,
  PicturePoint,
  RGB24,
} from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import type { SettingsPage } from "@squurl/ui";
import type { PageAsk } from "./shell/pdfPages.ts";

export type { PageAsk };

import type { CardSize } from "./shell/views.ts";
/** What an image is for: a mark the size of an icon (a collection's), a card in the grid, a picture
 * on a board seen from near (about 1,500 px at most: a board may show a hundred of them), the
 * focused view, or what plays there (a video's or an animated picture's file, served so the web
 * view can seek it by byte ranges). */
export type MediaUse = "mark" | "card" | "board" | "focus" | "play";

/** A menu bar item as the page describes it (`shell.setMenuItems`): menuBar.ts makes these. */
export interface MenuItemState {
  /** The palette registry's command id the item runs, e.g. "rail.toggle". */
  command: string;
  title: string;
  enabled: boolean;
  /** Shown with a check (the View menu's chosen order, kinds and card size). */
  checked?: boolean;
}

/** A copy of the library's database (`shell.libraryCopies`). */
export interface LibraryCopy {
  /** When it was taken, ISO 8601. */
  date: string;
  reason: "daily" | "premigration" | "prerestore" | "manual";
  /** What came into the library after it. Absent where nobody could tell. */
  since?: {
    added: number;
    /** How many of those have a file of their own. */
    files: number;
    /** Where all those files lie, in the library: `originals/2026/12`. Absent: in several folders. */
    folder?: string;
  };
}

/**
 * Why the library did not open (`shell.libraryFailure`): the failure screen chooses its title and
 * actions by it. The sentence a person reads comes with the core's error, not from here.
 */
export interface LibraryFailure {
  reason:
    | "locked"
    | "newer"
    | "damaged"
    | "linked-folder"
    | "not-a-library"
    | "not-ours"
    | "not-allowed"
    | "not-created"
    | "disk-full"
    | "read-only"
    | "other";
  /**
   * For `linked-folder`: the package's own folder (`snapshots`, `originals` or `derived`), or the path
   * inside the library of what else is a link.
   */
  folder?: string;
}

/** What a drag out of the window carries (`shell.beginFileDrag`); drop.ts `dragOutSaves`. */
export interface DragOutSaves {
  /** Saves that go as their original files, which the host names after their titles. */
  items: { id: ItemID }[];
  /** Saved pages and links, as their addresses. */
  links: { url: string; title?: string }[];
  /** Notes, as their text. */
  notes: string[];
  /** Where the pointer holds the top picture, as fractions of its width and height. */
  grab?: { x: number; y: number };
  /** The save under the pointer, drawn on top outside: its list and its index there. */
  pressed?: { kind: "items" | "links" | "notes"; index: number };
}

/** One library of the notices file: its name, version, SPDX license id and full license text. */
export interface LicensePackage {
  name: string;
  version: string;
  license: string;
  text: string;
}

/** A key with its modifiers, as `KeyboardEvent.code` names it. */
export interface ShortcutKeys {
  code: string;
  modifiers: readonly ("control" | "option" | "shift" | "command")[];
}

/** The shortcut for Squurl from any app, as the shell has it (`shell.anyAppShortcut`). */
export interface AnyAppState {
  /** Its key caps, "⌃" and "Space"; null while the person has chosen none. */
  keys: readonly string[] | null;
  /** The keys are Squurl's now; false when macOS did not give them. */
  works: boolean;
  suggestion: ShortcutKeys & { keys: readonly string[] };
  /** Why the shortcut just asked for was not taken; the one before stays. */
  refused: "key" | "modifier" | "apps" | "system" | "refused" | null;
}

export interface HostAnyApp {
  state(): Promise<AnyAppState>;
  /** Takes a shortcut, or gives it back to the other apps for null. */
  choose(shortcut: ShortcutKeys | null): Promise<AnyAppState>;
  /** While the person presses a new one, the one they have opens nothing. */
  pause(on: boolean): Promise<void>;
}

/** What `HostServices.smallPictures` takes at the most. */
export const SMALL_SIDE = 64;
export const SMALL_MOST = 256;

/** What the page drew first (`HostServices.firstFrame`). */
export type FirstScreen = "library" | "welcome" | "error" | "collections" | "boards";

/** The name of the app a file opens in, null when it is not known, false when it is not opened. */
export type OpensIn = string | null | false;

export interface HostServices {
  /**
   * URL of an image for an item, for a use. The host owns media addresses and decides which
   * size or variant serves the use; the interface never assembles one. Undefined shows the
   * item's dominant colour only. `size` is the card size a card is drawn at; a host whose
   * card picture is soft at Large may serve a larger file for it, and every other host ignores it.
   */
  mediaUrl(item: Item, use: MediaUse, size?: CardSize): string | undefined;
  /**
   * URL of what is lifted out of an item's picture on a board, about `pixels` on the longer side of the
   * whole picture: laid out as that is, and clear where the things are not. Absent where the host has
   * none, and undefined for a picture it has none of: then Lift is not offered there.
   */
  liftedUrl?: LiftedUrl;
  /**
   * Address of the small pictures of many items in one answer, for everything seen at once: a byte for
   * each of `ids`, 1 where its picture is there, then each picture pressed into a square of `side`
   * pixels (up to `SMALL_SIDE`, for up to `SMALL_MOST` items), four bytes a pixel, one under the
   * other. Absent, or for one that is not there, its own picture is read.
   */
  smallPictures?(ids: readonly ItemID[], side: number): string;
  /**
   * URL of a page of a saved PDF, from 1: the whole page at a width, or a part of it. Absent, or
   * undefined for one, the focused view shows the first page's picture alone.
   */
  pageUrl?(item: Item, page: number, ask: PageAsk): string | undefined;
  /**
   * What is in a collection file that is looked at (a move of `from: "collection"` that is `ready`), to
   * look around in before any of it is added. It can be read and not changed, and is gone with the move.
   */
  opened?(id: MoveID): OpenedCollection;
  /**
   * Address of the own icon of an agent app or a browser on this Mac. Nothing may be there: the letter
   * stands until the picture has loaded. Absent, letters stand.
   */
  appIcon?(app: AgentAppSetup | BrowserId): string | undefined;
  /** Opens Quick Look on items (Space in the grid). Absent: Space opens the focused view. */
  quickLook?(ids: readonly ItemID[], index: number): void;
  /** Closes Quick Look if it is open. */
  closeQuickLook?(): void;
  /**
   * The data is the bundled sample library, not the person's own: the shell says so with a
   * quiet marker, so nothing pretends to be real.
   */
  sample?: boolean;
  /**
   * The core visits the page of a link for its picture when the person asks (`items.fetchPicture`,
   * the Mac app). Absent in a browser and with the samples, whose core can visit nothing: Get
   * Picture is not offered there.
   */
  visitsPages?: boolean;
  /**
   * The window draws its own controls at the top left (the Mac app); keep that corner clear. False: it
   * has none (a browser), and nothing is kept clear. Absent, the corner is clear and nothing is in it.
   */
  windowControls?: boolean;
  /**
   * The first real screen (the library, the welcome, an error, or the collections) has been
   * drawn: called once, two frames after it first showed. The library shows once its first
   * layout page is laid out; later pages only add rows below. The Mac app keeps its window
   * transparent until then, so the window appears with its content. Absent: nothing waits.
   */
  firstFrame?(screen: FirstScreen): void;
  /**
   * Native intake (the Mac app): the host names dropped, pasted and chosen files by path and the
   * interface adds them as `items.add` file inputs, so no file is read into the page. Each
   * resolves with no paths when there was nothing native (an image dragged from a web page has
   * no file); the interface then reads the files the event carries, as in a browser.
   */
  intake?: HostIntake;
  /**
   * Whether the core can tell what looks like a picture that is not saved (`items.likePicture`): the
   * search then takes one that is dropped on it. The demo's core reads no pictures.
   */
  findsLike?: boolean;
  /**
   * The interface hands the host its Settings controls once mounted (and again if it remounts),
   * so a native menu item can open them; the returned function is called on unmount. Cmd+, in
   * the page does the same. Every control does nothing while a consent prompt is open.
   */
  connectSettings?(controls: SettingsControls): () => void;
  /**
   * Show in Squurl from the browser extension (the Mac app's `shell.showItem`): calls `listener`
   * with the item to select, and whether to open it (the panel's ⌘Return); returns the
   * unsubscribe. The window has already come forward.
   */
  onShowItem?(listener: (id: ItemID, open: boolean) => void): () => void;
  /**
   * Squurl from any app: the shortcut that puts the small panel over the app the person is in (the
   * Mac app). Absent in a browser and with the sample library: Settings has no such row.
   */
  anyApp?: HostAnyApp;
  /**
   * Opens an http(s) address in the person's default browser (the Mac app). Rejects when the
   * host refuses it. Absent: the interface opens it as a link that opens a new window.
   */
  openExternal?(url: string): Promise<void>;
  /** Makes plain text the one entry on the system clipboard. Absent: the page's clipboard. */
  copyText?(text: string): Promise<void>;
  /**
   * Hands a drag that left the window to the system (the Mac app's `shell.beginFileDrag`), so the
   * saves land in another app. Resolves when that drag ends: "copy" when something took them,
   * "none" when nothing did; rejects when the drag could not begin. Absent in a browser: the
   * page's drag stops at the window's edge.
   */
  dragOut?(saves: DragOutSaves): Promise<"copy" | "none">;
  /** What is lifted out of a picture, out of the app. Absent where there is none (as `liftedUrl`). */
  lifted?: LiftedOut;
  /** A board's picture out of the app (the Mac app; absent in a browser, which cannot draw one). */
  boardPicture?: BoardPictureOut;
  /** A board as a PDF, a page for each frame. Where there is none only pictures are offered. */
  boardPDF?: BoardPDFOut;
  /** And as a movie. */
  boardMovie?: BoardMovieOut;
  /** What becomes of everything as one picture (../wall). Where there is none it is not offered. */
  keptPicture?: KeptPictureOut;
  /** A collection out of the app as one file. Absent where no file can be written. */
  collectionFile?: CollectionFileOut;
  /** Shows an item's original file in Finder. Rejects when there is no file to show. */
  reveal?(id: ItemID): Promise<void>;
  /** Shows the originals of several items in one Finder window. Rejects when one has no file. */
  revealItems?(ids: readonly ItemID[]): Promise<void>;
  /**
   * Puts the originals' files on the system clipboard (1 to 500; one picture: its image data
   * too). The Mac app's `shell.copyPicture`; absent in a browser. Rejects when one has no file.
   */
  copyPicture?(ids: readonly ItemID[]): Promise<void>;
  /**
   * Keeps pictures and videos in sight, each in a bare window over every app (the Mac app's
   * `shell.keepInSight`; absent in a browser). All of them or none. Rejects when none could be shown.
   */
  keepInSight?(ids: readonly ItemID[]): Promise<KeptInSight>;
  /**
   * Opens an item's original in the Mac's default app for it. Rejects when there is no file. One
   * that is not opened from Squurl (`defaultApp`) is shown in Finder.
   */
  openFile?(id: ItemID): Promise<void>;
  /**
   * The display name of the app the Mac opens an item's original with; null when none; false for a
   * file that is not opened from Squurl, such as a program or an archive. Asked for each item: what
   * a file is said to be is no word on what it is.
   */
  defaultApp?(id: ItemID): Promise<OpensIn>;
  /**
   * Whether an item's original is a picture that would take too much memory to be shown in the
   * window. The host never hands one over; it opens in another app as any file does.
   */
  isTooLarge?(id: ItemID): Promise<boolean>;
  /**
   * Shows the system's share picker at a page point, for originals, links and a note's text
   * (`shell.share`). Resolves once the picker is up; absent in a browser.
   */
  share?(
    what: { items?: readonly ItemID[]; urls?: readonly string[]; text?: string },
    at: { x: number; y: number },
  ): Promise<void>;
  /**
   * Shows the library folder in Finder (the Mac app; absent in a browser), or, when the library
   * did not open, whatever is at its place. Rejects when nothing is there.
   */
  revealLibrary?(): Promise<void>;
  /** Shows the app itself in Finder (the Mac app; absent in a browser). */
  revealApp?(): Promise<void>;
  /**
   * The appearance of the whole app, every window, menu and panel (Settings → General): the Mac
   * app's `shell.setAppearance`, after which the page follows through `prefers-color-scheme`;
   * in a browser, the page's own scheme. For the app's own interface only, never a Core API
   * command. Rejects when the host refused, and then nothing changed.
   */
  setAppearance?(appearance: Appearance): Promise<void>;
  /**
   * How large the whole interface is drawn (Settings → General): the Mac app's `shell.setTextSize`,
   * which zooms the page, here and in the panel over other apps. Rejects when the host refused, and
   * then nothing changed. Absent in a browser, which zooms its pages itself.
   */
  setTextSize?(percent: TextSize): Promise<void>;
  /**
   * A menu bar item was chosen (the Mac app's `shell.menuCommand`): calls `listener` with the
   * palette registry's command id; returns the unsubscribe. The window has already come forward.
   * Absent in a browser, which has no menu bar.
   */
  onMenuCommand?(listener: (command: string) => void): () => void;
  /**
   * Tells the menu bar each page item's title, whether it is enabled and checked (the Mac app's
   * `shell.setMenuItems`), the whole list each time; an item left out is disabled. `editing`: a
   * text field has focus, so Undo and Select All are the field's own and the items that act on
   * saves are disabled. For the app's own interface only. Absent in a browser.
   */
  setMenuItems?(items: readonly MenuItemState[], editing?: boolean): void;
  /**
   * Where the window buttons' centers sit, in CSS pixels from the window's top, or `null` for the
   * system's place (the Mac app's `shell.setWindowButtons`): 32 while the rail is hidden, on the
   * toolbar's line. Absent in a browser, which has no window buttons.
   */
  setWindowButtons?(centerY: number | null): void;
  /**
   * Fades the window buttons out, or back in (the Mac app's `shell.hideWindowButtons`): while a
   * board is presented they go and come with the pointer. They can be pressed all the same, and
   * the host brings them back by itself when the page is gone. Absent in a browser.
   */
  hideWindowButtons?(hidden: boolean): void;
  /**
   * A board is presented or a collection plays from here on, or no more (the Mac app's
   * `shell.presentingBoard`): the host keeps the display on meanwhile. It ends by itself when the page is gone. Absent in a browser.
   */
  presentingBoard?(on: boolean): void;
  /**
   * What Squurl is built from, for About's "Open-Source Licenses": the packages of the notices
   * file in the app's own Resources (the Mac app's `shell.licenses`), in the file's order. For
   * the app's own interface only, never a Core API command. Rejects when the file cannot be read.
   * Absent in a browser, where About has no such row.
   */
  licenses?(): Promise<LicensePackage[]>;
  /**
   * The macOS version the host reports in `shell.info` ("26.7"), for About's Copy details. Absent
   * in a browser, where the details leave the line out.
   */
  macOS?: string;
  /**
   * The Mac's open panel for one folder (Settings → Capture's "Add Folder…" and "Locate…"): its
   * path, or `null` when the person canceled. For the app's own interface only, never a Core API
   * command. Absent in a browser, where the page hides both controls.
   */
  chooseFolder?(): Promise<string | null>;
  /**
   * The Mac's open panel for a Squurl library (`shell.chooseLibrary`): its path, or `null` when the
   * person canceled. For the app's own interface only, never a Core API command. Absent in a
   * browser, where the page leaves its button out.
   */
  chooseLibrary?(): Promise<string | null>;
  /**
   * The library that Finder or the Dock gave the app (`shell.takeLibrary`), once: its path, or `null`
   * when there is none. Absent in a browser.
   */
  givenLibrary?(): Promise<string | null>;
  /** Calls `listener` when there is one to take; returns the unsubscribe. */
  onLibraryGiven?(listener: () => void): () => void;
  /**
   * The Mac's own color sampler (the search's "Pick a Color on Screen…"): the color picked, or
   * `null` when the person canceled. Absent in a browser, where the button is left out.
   */
  sampleColor?(): Promise<RGB24 | null>;
  /**
   * Shows a watched folder in Finder by its id: the host finds the path in the core's own list
   * (`inbox.folders`) and rejects an id it does not know, so the page never names a path.
   * Absent in a browser.
   */
  revealFolder?(id: string): Promise<void>;
  /**
   * The copies of the library's database that pass the check, newest first (the Mac app). Empty
   * unless the library could not be opened because its database is damaged: the app's own, or with
   * `chosen` the one of the person's that they chose just before. Both can be damaged at once.
   */
  libraryCopies?(chosen?: boolean): Promise<LibraryCopy[]>;
  /**
   * Puts the copy taken at `date` in place of the damaged database. The app then starts again; one that
   * was chosen opens at once.
   */
  openLibraryCopy?(date: string, chosen?: boolean): Promise<void>;
  /** Why the library did not open; `undefined` when it is open (the Mac app). */
  libraryFailure?(): Promise<LibraryFailure | undefined>;
  /**
   * Whether part of the library could not be read and was left out as it opened, and the person was
   * not told of it yet (the Mac app).
   */
  libraryMended?(): Promise<boolean>;
  /** The person was told, and with `show` wants to see the library's database as it was. */
  libraryMendedTold?(show: boolean): Promise<void>;
  /** Starts the app again ("Try Again" on the failure screen); resolves before it quits. */
  relaunch?(): Promise<void>;
  /**
   * The person's choices about how this copy of the app shows things, kept by the host (the Mac
   * app: `preferences.json` in its support folder). Only preferences.ts reads or writes them.
   * Absent: a choice lasts for the run.
   */
  preferences?: HostPreferences;
  /**
   * Squurl's own updates (the Mac app's `shell.update*` commands and `shell.updateChanged`).
   * Absent in a browser: Settings then says this build does not check for updates.
   */
  updates?: HostUpdates;
  /**
   * Opens the bundled sample library beside the person's own (the Mac app with the real core):
   * a fresh in-window core each time, thrown away by `close()`. Absent where the samples cannot
   * open at run time (a browser, the site's demo, `--sample-library`).
   */
  sampleLibrary?(): SampleSession | Promise<SampleSession>;
}

/** The sample library opened at run time: its own client and pictures, until `close()`. */
export interface SampleSession {
  client: CoreClient;
  mediaUrl: HostServices["mediaUrl"];
  /** For the samples whose things were lifted beforehand. */
  liftedUrl?: NonNullable<HostServices["liftedUrl"]>;
  /** Ends the samples' core; nothing of it is kept. */
  close(): void;
}

/** A collection file that is looked around in: its own core, which only reads, and its own pictures. */
export interface OpenedCollection {
  client: CoreClient;
  mediaUrl: HostServices["mediaUrl"];
  pageUrl?: NonNullable<HostServices["pageUrl"]>;
}

/** The update state as the shell gives it (BRIDGE.md, "Updates"); every key always present. */
export interface UpdateState {
  phase: "off" | "idle" | "checking" | "downloading" | "ready" | "installing" | "failed";
  reason: "not-set-up" | "not-in-applications" | null;
  automatic: boolean;
  /** The version running, as the shell gives it. */
  current: string;
  /** The version found by the last check (from the feed: text from outside). */
  available: string | null;
  /** The end of the last check, failed or not (ISO 8601). */
  lastChecked: string | null;
  error: "offline" | "bad-signature" | "other" | null;
  /** The ready note was put away for `available` ("Later"). */
  noteDismissed: boolean;
  /** The version run before this one, once, on the first start after an update. */
  updatedFrom: string | null;
}

/** The host's update commands. Each command rejects when the shell refuses it. */
export interface HostUpdates {
  /** The state now (`shell.updateState`). Subscribe with `onChange` first: events are not replayed. */
  state(): Promise<UpdateState>;
  /** Calls `listener` with the whole state on every change; returns the unsubscribe. */
  onChange(listener: (state: UpdateState) => void): () => void;
  check(): Promise<void>;
  setAutomatic(on: boolean): Promise<void>;
  restart(): Promise<void>;
  dismissNote(version: string): Promise<void>;
  acknowledgeUpdated(): Promise<void>;
}

/** A picture of a board as a file: what `boards.picture` takes, and what the file is called. */
export interface BoardPictureWanted {
  id: BoardID;
  frameId?: NodeID;
  scale: number;
  background: BoardBackground;
  /** Without its extension. */
  name: string;
  /** Another one for every change of the board: a picture drawn before it is not used again. */
  version: string;
}

/**
 * What becomes of a board's picture. The host draws it once and keeps it for all of these; each
 * rejects with a plain sentence when it cannot be drawn or put there.
 */
export interface BoardPictureOut {
  /** Draws it ahead, for whatever comes next; null lets go of it. */
  ready(picture: BoardPictureWanted | null): Promise<void>;
  /** Asks where and saves it there. False when the person decided against it. */
  save(picture: BoardPictureWanted): Promise<boolean>;
  copy(picture: BoardPictureWanted): Promise<void>;
  /**
   * Hands a drag to the system, from the press that is down now; `grab` is where the picture is
   * held, as fractions of its size. "copy" when something took it.
   */
  dragOut(picture: BoardPictureWanted, grab: { x: number; y: number }): Promise<"copy" | "none">;
}

/**
 * What becomes of the picture the page has drawn of everything in a view. The page gives its bytes
 * alone: the host writes the file anew and names it. Each rejects with a plain sentence.
 */
export interface KeptPictureOut {
  /** The picture whatever comes next is done with, a JPEG; null lets go of it. */
  give(picture: Blob | null): Promise<void>;
  /** Asks where and saves it there. False when the person decided against it. */
  save(): Promise<boolean>;
  copy?(): Promise<void>;
  /** The system's share picker beside a point of the page. */
  share?(at: { x: number; y: number }): Promise<void>;
  /** Hands a drag to the system, from the press that is down now. */
  dragOut?(grab: { x: number; y: number }): Promise<"copy" | "none">;
}

/** A board as a PDF: what `boards.pdf` takes, and what the file is called. */
export interface BoardPDFWanted {
  id: BoardID;
  background: BoardPageBackground;
  /** It ends with who made what is on its pages. */
  credits: boolean;
  /** Without its extension. */
  name: string;
  /** Another one for every change of the board, as a picture has it. */
  version: string;
}

/** A board as a movie: what `boards.movie` takes, and what the file is called. */
export interface BoardMovieWanted {
  id: BoardID;
  background: BoardPageBackground;
  shape: BoardMovieShape;
  pace: BoardMoviePace;
  /** Without its extension. */
  name: string;
  /** Another one for every change of the board, as a picture has it. */
  version: string;
}

/**
 * What becomes of a file made of a board. The host makes it once and keeps it for both; each rejects
 * with a plain sentence when it cannot be made or put there.
 */
export interface BoardFileOut<Wanted> {
  /**
   * Makes it ahead and says how large it is, and of a movie how many items could not be played; null
   * lets go of it.
   */
  ready(file: Wanted | null): Promise<{ bytes: number; stands?: number } | null>;
  /** Asks where and saves it there. False when the person decided against it. */
  save(file: Wanted): Promise<boolean>;
  /** Gives up the one that is being made: whoever waits for it is told so. */
  stop(): Promise<void>;
  /** Hears how far it is, a PDF by its pages and a movie by its seconds; returns the unsubscribe. */
  onDrawn(listener: (drawn: { done: number; of: number }) => void): () => void;
}
export type BoardPDFOut = BoardFileOut<BoardPDFWanted>;
export type BoardMovieOut = BoardFileOut<BoardMovieWanted>;

/** A collection as one file: what `collections.saveFile` takes, and what the file is called. */
export interface CollectionFileWanted {
  id: CollectionID;
  /** Without its extension. */
  name: string;
  notes: boolean;
  details: boolean;
  descriptions: boolean;
  places: boolean;
  /** Another one for every change of the collection, as a board's picture has it. */
  version: string;
}

/** What became of the file. */
export interface CollectionFileAnswer {
  /** It was saved, dropped somewhere, or handed to the share picker. */
  done: boolean;
  /** Why the core made none (`collections.saveFile`). */
  refused?: string;
  file?: Omit<CollectionsSaveFileResult, "path">;
}

/** The host makes the file once and keeps it for a drag and for sharing. */
export interface CollectionFileOut {
  /** Makes it ahead of a drag; null lets go of it. */
  ready(file: CollectionFileWanted | null): Promise<void>;
  /** Asks where and saves it there; not `done` when the person decided against it. */
  save(file: CollectionFileWanted): Promise<CollectionFileAnswer>;
  /** Shows the system's share picker at a page point. */
  share(file: CollectionFileWanted, at: { x: number; y: number }): Promise<CollectionFileAnswer>;
  /** Hands a drag to the system, from the press that is down now, as `BoardPictureOut.dragOut` does. */
  dragOut(
    file: CollectionFileWanted,
    grab: { x: number; y: number },
  ): Promise<CollectionFileAnswer>;
}

/** How the app looks: light, dark, or as the Mac is set ("system"). */
export const APPEARANCES = ["system", "light", "dark"] as const;
export type Appearance = (typeof APPEARANCES)[number];

/** How large the whole interface is drawn, in percent. */
export const TEXT_SIZES = [100, 110, 125, 150] as const;
export type TextSize = (typeof TEXT_SIZES)[number];

/** A host's store of preferences: a flat table of text keys and text values (JSON, here). */
export interface HostPreferences {
  /** Every stored value as it was when the page started, read without waiting. */
  readonly initial: Readonly<Record<string, string>>;
  /**
   * Stores a value, or removes the key (`null`). Never throws and never rejects: a choice that
   * could not be saved is simply not remembered.
   */
  set(key: string, value: string | null): void;
}

/** The host's commands as the interface's helpers reach them: set by the shell while mounted. */
interface Connected {
  host: HostServices;
  /** Shows one plain sentence in the shell's toast. */
  failed(message: string): void;
}

let connected: Connected | null = null;

/**
 * The shell hands its host and its toast to the helpers that open addresses and copy text
 * (shell/address.ts, shell/clipboard.ts), which any part of the interface may call. Returns the
 * function that takes them back.
 */
export function connectHost(host: HostServices, failed: (message: string) => void): () => void {
  const entry: Connected = { host, failed };
  connected = entry;
  return () => {
    if (connected === entry) connected = null;
  };
}

/** How many are in sight now, or that they would be more than `most`, with `already` there. */
export type KeptInSight = { kept: number } | { most: number; already: number };

/** The connected host, or null (no shell mounted, as in a lone component's story). */
export function connectedHost(): Connected | null {
  return connected;
}

/** Settings, for the host's menu (Squurl › Settings…, Cmd+,). */
export interface SettingsControls {
  /**
   * Opens Settings on `page`, or on the page open last (General the first time); Activity at one of
   * its lines.
   */
  open(page?: SettingsPage, line?: string): void;
  /** Opens Settings on About's list of what changed (the toast's "What’s New"). */
  openWhatsNew?(): void;
  close(): void;
  /** Opens Settings, or closes it when open: what Cmd+, does in the page. */
  toggle(): void;
  isOpen(): boolean;
}

export interface HostFiles {
  readonly paths: readonly string[];
  /** The http or https address a dropped picture came with (a browser's page or picture). */
  readonly source?: { readonly url: string; readonly title?: string } | null;
  /** A drop's addresses when it carried no file and no picture, each saved as a link. */
  readonly links?: readonly { readonly url: string; readonly title?: string }[];
  /**
   * How many files the drop promised that never arrived (the Mac shell's `shell.takeDrop`), only
   * when above zero: each is said as a file that could not be read. The browser never sets it.
   */
  readonly missing?: number;
  /**
   * Those of `paths` that are collections saved as one file, which the host tells by their first
   * bytes when a name does not say so. The browser never sets it.
   */
  readonly collections?: readonly string[];
  /**
   * Those of `paths` that show as no picture, video or PDF, which the host tells by their bytes: they
   * are not added. The browser never sets it.
   */
  readonly unsupported?: readonly string[];
  /**
   * Those of `paths` that are folders: they are brought in as collections, with the files beside
   * them. The browser never sets it.
   */
  readonly folders?: readonly string[];
  /** Called once the files are added (or failed), so the host can remove temporary copies. */
  done?(): void;
}

export interface HostIntake {
  /** The files of the drop that just reached the page. */
  drop(): Promise<HostFiles>;
  /** The files, or image data saved to a temporary file, on the clipboard. */
  paste(): Promise<HostFiles>;
  /** Asks for files with the system's open panel (the Add button). */
  choose(): Promise<HostFiles>;
  /** Asks for folders alone (Bring In a Folder…). Absent in a browser, which names no folder. */
  chooseFolders?(): Promise<HostFiles>;
  /** Files opened with the app (its Dock icon, Open With, the Services item), once. */
  opened?(): Promise<HostFiles>;
  /** Calls `listener` when there are opened files to take; returns the unsubscribe. */
  onOpened?(listener: () => void): () => void;
}

/** Things of a picture as a file of their own, a PNG with a clear ground. */
export interface LiftedWanted {
  id: ItemID;
  /** A point on each of them; absent, all there are. */
  at?: PicturePoint[];
  /** What the file is called, without its extension. */
  name: string;
  /** Another one whenever the picture itself is another. */
  version: string;
}

/** The host makes the file once and keeps it for a copy and a drag. Each rejects when it could not. */
export interface LiftedOut {
  /** Makes it ahead of a drag; null lets go of it. */
  ready(lifted: LiftedWanted | null): Promise<void>;
  copy(lifted: LiftedWanted): Promise<void>;
  /** Hands a drag to the system, from the press that is down now, as `BoardPictureOut.dragOut` does. */
  dragOut(lifted: LiftedWanted, grab: { x: number; y: number }): Promise<"copy" | "none">;
}

export type LiftedUrl = (item: Item, lift: BoardLift, pixels: number) => string | undefined;

/** A browser with nothing native: colour placeholders, no Quick Look. */
export const browserHost: HostServices = {
  mediaUrl: () => undefined,
};
