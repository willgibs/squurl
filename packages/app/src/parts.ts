// The app's own parts one by one, for a page that shows them outside the app: the site's home page
// draws them as it is built (apps/site/src/build/parts), so its words and looks are the app's.
// Nothing in the app imports this.

export { BoardPage } from "./boards/BoardPage.tsx";
export { boardDrawing } from "./boards/draw.tsx";
export { BoardSession } from "./boards/session.ts";
export { CollectionPicturesContext } from "./collections/CollectionPicture.tsx";
export { ColorPopover } from "./shell/ColorPopover.tsx";
export { Inspector, type InspectorProps } from "./shell/Inspector.tsx";
export { itemLabel } from "./shell/labels.ts";
export type { MediaOf } from "./shell/media.ts";
export { smallPart } from "./shell/parts.ts";
export { SearchCapsule } from "./shell/SearchCapsule.tsx";
export { ROW_ASKS } from "./shell/similarAsks.ts";
export { startPlaces } from "./shell/startLayout.ts";
export { usePictureCaptions } from "./shell/usePictureCaptions.tsx";
export { WALL_ORDER_LABELS, WALL_ORDERS } from "./shell/views.ts";
export { SortPage, type SortPageProps } from "./sort/SortPage.tsx";
