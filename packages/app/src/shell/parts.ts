// What the library's first screen does not draw, each part its own chunk, fetched just after that
// screen (../lazy.ts) so the first open after launch never waits. Whatever stands in the shell from
// the start says when it wants its part (`usePart`): first-page.spec.ts fails on one that does not.
// Only types come from these modules here: a value import would pull a part back into the first
// chunk, which `apps/mac-ui/check-bundle.ts` holds to its budget.
import { lazyPart } from "../lazy.ts";

export const palettePart = lazyPart(() => import("../palette/Palette.tsx").then((m) => m.Palette));
export const settingsPart = lazyPart(() => import("./Settings.tsx").then((m) => m.Settings));
export const pairingPromptPart = lazyPart(() =>
  import("./Pairing.tsx").then((m) => m.PairingPrompt),
);
/** The focused view, with its player and its pages; and the inspector beside it. */
export const focusStagePart = lazyPart(() => import("./FocusStage.tsx").then((m) => m.FocusStage));
export const inspectorPart = lazyPart(() => import("./Inspector.tsx").then((m) => m.Inspector));
/** Rediscover: its rule, its page, and what stands around a save there. */
export const rediscoverPart = lazyPart(() => import("../rediscover/part.ts"));

/** Sorting the Inbox: its session and its page. */
export const sortPart = lazyPart(() => import("../sort/index.ts"));

/** What the toolbar's agents button opens. */
export const agentsPanelPart = lazyPart(() =>
  import("./AgentsPanel.tsx").then((m) => m.AgentsPanel),
);

/** The words a search found inside a picture, on its card. */
export const captionPart = lazyPart(() => import("./PictureCaption.tsx"));

/** The two dates and the month under the search field; and the colors there. */
export const datePickerPart = lazyPart(() => import("./DatePicker.tsx").then((m) => m.DatePicker));
export const colorPopoverPart = lazyPart(() =>
  import("./ColorPopover.tsx").then((m) => m.ColorPopover),
);

/** The Collections page: its shelves, and what is done on them. */
export const collectionsPart = lazyPart(() =>
  import("../collections/CollectionsView.tsx").then((m) => m.CollectionsView),
);

/** The questions: to delete forever, to name a new collection, to open an earlier copy. */
export const questionsPart = lazyPart(() => import("./questions.ts"));

/** The Boards page, an open board, the pictures of boards, and the engine under them. */
export const boardPart = lazyPart(() => import("../boards/part.ts"));

export const SHELL_PARTS = [
  palettePart,
  settingsPart,
  pairingPromptPart,
  focusStagePart,
  inspectorPart,
  rediscoverPart,
  sortPart,
  agentsPanelPart,
  captionPart,
  datePickerPart,
  colorPopoverPart,
  collectionsPart,
  questionsPart,
  boardPart,
] as const;
