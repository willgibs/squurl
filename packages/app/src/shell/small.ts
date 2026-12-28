// What opens from the first screen and is small: the Collections page, the head of a collection's
// own page and of the Trash with the line of an agent that added to it, the toolbar's menus, the
// words found inside a picture and what asks for them, the ways in at a new library's foot, the end
// of More Like This, and the questions with the dialog they stand in. One chunk (./parts.ts),
// because each file more is a request more where the demo runs.
export { PictureTextMatches, SearchPictures } from "@squurl/data";
export { CollectionsView } from "../collections/CollectionsView.tsx";
export { HiddenHead } from "../collections/HiddenHead.tsx";
export { NewCollectionDialog } from "../collections/NewCollectionDialog.tsx";
export { Shelves } from "../collections/shelves.ts";
export { dropWords, giveTo } from "../searches/give.ts";
export { searchActions } from "../searches/keeping.ts";
export { GoneCondition, NewerSearch, NothingYet } from "../searches/SearchEmpty.tsx";
export { SearchHead } from "../searches/SearchHead.tsx";
export { ActivityHead, NoneLeft } from "./ActivityHead.tsx";
export { AgentsPanel } from "./AgentsPanel.tsx";
export { offerAnyApp } from "./anyAppOffer.ts";
export { CollectionHead } from "./CollectionHead.tsx";
export { CollectionLineContent } from "./CollectionLine.tsx";
export { ColorPopover } from "./ColorPopover.tsx";
export { ColorStrip } from "./ColorStrip.tsx";
export { closestLine } from "./closestWords.ts";
export { offeredCopy } from "./copyWords.ts";
export { DatePicker } from "./DatePicker.tsx";
export { answerTrash } from "./deleting.ts";
export { FirstDays } from "./FirstDays.tsx";
export { keepFocus } from "./focusKept.ts";
export { LikeEndLine } from "./LikeEnd.tsx";
export { MakerDialog } from "./MakerDialog.tsx";
export { pictureCaption } from "./matchCaption.ts";
export { OpenCopyQuestion } from "./OpenCopyQuestion.tsx";
export { PictureCaption } from "./PictureCaption.tsx";
export { RowMenu, RowName } from "./RowMenu.tsx";
export { slideRail } from "./railSlide.ts";
export { SavesElsewhere } from "./SavesSigns.tsx";
export { SearchList } from "./SearchList.tsx";
export { saveMakers } from "./saveMaker.ts";
export { ShelfFlight } from "./shelfFlight.ts";
export { TrashQuestion } from "./Trash.tsx";
export { TrashHead } from "./TrashHead.tsx";
export { ViewMenuContent } from "./ViewMenus.tsx";
export { viewFor, whereabouts } from "./whereabouts.ts";
