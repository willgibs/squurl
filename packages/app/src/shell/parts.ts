// What the library's first screen does not draw, each part its own chunk, fetched just after that
// screen (../lazy.ts) so the first open after launch never waits. Whatever stands in the shell from
// the start says when it wants its part (`usePart`): first-page.spec.ts fails on one that does not.
// Only types come from these modules here: a value import would pull a part back into the first
// chunk, which `apps/mac-ui/check-bundle.ts` holds to its budget.
import { popupPart } from "@squurl/ui";
import { lazyPart } from "../lazy.ts";

/** What listens and what speaks by itself, from the first screen on. */
export const afterPart = lazyPart(() => import("./after.ts"));
export type After = typeof import("./after.ts");
/** What is done to the library; asked for before it is here, it is done in its turn (acts.ts). */
export const doingPart = lazyPart(() => import("./doing.ts"));
export type Doing = typeof import("./doing.ts");
/** What an empty library shows. There it is the first screen, which waits for it (useStart.tsx). */
export const startPart = lazyPart(() => import("./startPart.ts"));

export const palettePart = lazyPart(() => import("../palette/Palette.tsx").then((m) => m.Palette));
/** Settings, and the notes that stay at the rail's foot: one leads there, in the same words. */
export const settingsPart = lazyPart(() => import("./Settings.tsx"));
export const pairingPromptPart = lazyPart(() =>
  import("./Pairing.tsx").then((m) => m.PairingPrompt),
);
/** The focused view, with its flight, its player and its pages; and the inspector beside it. */
export const stagePart = lazyPart(() => import("./stagePart.ts"));
export const inspectorPart = lazyPart(() => import("./Inspector.tsx").then((m) => m.Inspector));
/** What is lifted out of the open picture. Fetched as the first is asked for. */
export const liftedPart = lazyPart(() =>
  import("../lifted/LiftLayer.tsx").then((m) => m.LiftLayer),
);
/** Rediscover: its rule, its page, and what stands around a save there. */
export const rediscoverPart = lazyPart(() => import("../rediscover/part.ts"));

/** Runs of screenshots, which lie as stacks in the Inbox, and the head of an opened one. */
export const runsPart = lazyPart(() => import("../runs/part.ts"));

/** Sorting the Inbox: its session and its page. */
export const sortPart = lazyPart(() => import("../sort/index.ts"));

/** The Collections page, the toolbar's popovers, and the questions. */
export const smallPart = lazyPart(() => import("./small.ts"));

/** What is done to chosen saves: the bar at the window's foot, a card's menus, and the drag. */
export const chosenPart = lazyPart(() => import("./chosen.ts"));
/** Two to four of them looked at together. */
export const comparePart = lazyPart(() =>
  import("../compare/ComparePage.tsx").then((m) => m.ComparePage),
);
/** The page while the library is on a disk that is away, or not where it was. */
export const awayPart = lazyPart(() => import("../place/AwayPage.tsx").then((m) => m.AwayPage));
/** The ways to another library, below one that did not open. */
export const otherLibrariesPart = lazyPart(() =>
  import("../place/OtherLibraries.tsx").then((m) => m.OtherLibraries),
);
/** Another library, by a command or from Finder, and the question before it is opened. */
export const openAnotherPart = lazyPart(() =>
  import("../place/OpenAnother.tsx").then((m) => m.OpenAnother),
);
/** Bringing in folders: the panel that asks, and the line at the window's foot. */
export const movesPart = lazyPart(() =>
  import("../moves/MovesLayer.tsx").then((m) => m.MovesLayer),
);

/** Get Picture: the visits to the pages of links, and the line that tells of them. */
export const linksPart = lazyPart(() =>
  import("../links/LinksLayer.tsx").then((m) => m.LinksLayer),
);

/** The whole view in the window at once, and the pinch that leads there. */
export const everythingPart = lazyPart(() => import("../wall/part.ts"));

/** Play: one picture after another over the window. Fetched as it is asked for. */
export const playPart = lazyPart(() => import("./play/Play.tsx").then((m) => m.Play));

/** The panel that saves a collection as one file. */
export const filePart = lazyPart(() =>
  import("../collections/FilePanel.tsx").then((m) => m.FilePopover),
);

/** The page of a collection file somebody looks around in. Few are ever opened: fetched when one is. */
export const openedPart = lazyPart(() =>
  import("../opened/OpenedPage.tsx").then((m) => m.OpenedPage),
);

/**
 * What looks like a picture that is not saved. Fetched as a drag comes over the window or a picture is
 * pasted into the search: few ask, and it is here before the pointer has reached the search.
 */
export const findPart = lazyPart(() => import("../find/part.ts"));

/** The Boards page, an open board, the pictures of boards, and the engine under them. */
export const boardPart = lazyPart(() => import("../boards/part.ts"));

/** What plays a video on its card. Nothing else asks for it: it listens on the page by itself. */
const alivePart = lazyPart(() => import("../alive.ts").then((m) => m.bringAlive()));

/** All of them, what a person is likeliest to ask for first: the menus, popovers, hints and toasts. */
export const SHELL_PARTS = [
  afterPart,
  popupPart,
  doingPart,
  chosenPart,
  comparePart,
  palettePart,
  settingsPart,
  pairingPromptPart,
  stagePart,
  inspectorPart,
  rediscoverPart,
  runsPart,
  sortPart,
  smallPart,
  boardPart,
  everythingPart,
  movesPart,
  linksPart,
  openAnotherPart,
  alivePart,
  startPart,
] as const;
