import { isPage } from "@squurl/api/page-card";
import type { Item, ItemID } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { type FoundWords, tileOf } from "@squurl/data";
import {
  type ReactElement,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { FocusMorphLayer } from "../grid/FocusMorphLayer.tsx";
import type { GridHandle } from "../grid/index.ts";
import type { MorphOptions } from "../grid/morph.ts";
import type { OpensIn } from "../host.ts";
import { canBeInSight } from "../inSight.ts";
import { type VisitsBoard, wantsPicture } from "../links/board.ts";
import { openAddress } from "./address.ts";
import { isSvg } from "./details.ts";
import type { InspectorSwitch } from "./FocusCorner.tsx";
import type { PageFile, PageNote, PagePicture } from "./FocusPage.tsx";
import { FocusStage, type StageLift, type StagePage } from "./FocusStage.tsx";
import { focusIsFree } from "./focus.ts";
import { type FocusPage, filePage, pageOf } from "./focusPage.ts";
import { spokenLabel } from "./labels.ts";
import type { MediaOf, PageMedia } from "./media.ts";
import { FILE_MISSING_PANEL } from "./messages.ts";
import { paperOf } from "./paper.ts";
import type { StageDrag } from "./useDragOut.ts";
import type { FileCheck } from "./useMissingFiles.ts";
import type { Stage } from "./useStage.ts";
import type { UndoLog } from "./useUndoLog.ts";
import type { CardSize } from "./views.ts";
import { openingRect, ownSize, type Size } from "./zoom.ts";

const never = () => () => {};
/** What the page of such a picture says. */
const TOO_LARGE = "This picture is too large to show here";

export interface StageLayerProps {
  stage: Stage;
  grid: RefObject<GridHandle<ItemID, Item> | null>;
  mediaOf: MediaOf;
  /** The host's pictures of a PDF's pages. */
  pageMedia: PageMedia | undefined;
  /** The words a search found it by: on a page of a PDF, or of a detail. */
  foundOn: ((id: ItemID) => FoundWords | undefined) | undefined;
  size: CardSize;
  files: FileCheck;
  /** The room at the right that the picture leaves for what stands beside it. */
  room: number;
  /** That room as an opening picture will find it: asked before the stage has opened. Stable. */
  openingRoom(): number;
  /** The Inspector's button, beside Close; absent where there is no Inspector. */
  inspector?: InspectorSwitch | undefined;
  /** What the host can do with an original; each is absent where it cannot. */
  openFile: ((id: ItemID) => void) | undefined;
  defaultApp: ((id: ItemID) => Promise<OpensIn>) | undefined;
  isTooLarge: ((id: ItemID) => Promise<boolean>) | undefined;
  onReveal: ((id: ItemID) => Promise<void>) | undefined;
  onKeepInSight: ((ids: readonly ItemID[]) => void) | undefined;
  /** Absent, a note can be read and not written. */
  onNote?: PageNote["onSave"] | undefined;
  /** Moves the save shown to the Trash, offered where its file is missing. */
  onTrash(): void;
  /** The save shown is dragged into another app; absent where the host cannot carry it. */
  onDragOut: StageDrag | undefined;
  /** Where what is lifted out of pictures is, and its way out; absent where nothing can be lifted. */
  lifted?: Pick<StageLift, "url" | "out"> | undefined;
  /** Get Picture for a link that is open; absent where nothing visits a page. */
  pictures: { board: VisitsBoard; get(link: Item): void; stop(id: ItemID): void } | undefined;
  /** For what is changed on the picture itself, its details; absent where nothing can be. */
  client?: CoreClient | undefined;
  undo: UndoLog;
  announce(text: string): void;
  /** What stands around the save: the Inspector, in the focused view, told what stands on the
   * stage in place of a picture, so that neither says what the other does. */
  children?: (page: FocusPage["kind"] | undefined) => ReactNode;
}

/**
 * The stage as it is drawn, the same for every way of showing one save: the picture and its flight
 * from the card, its zoom and its player, a page in place of a picture, the panel for a missing
 * file, and where the focus goes as it opens and closes.
 */
export function StageLayer(p: StageLayerProps): ReactElement {
  const { stage, grid, mediaOf, files } = p;
  const { client } = p;
  const { id, item, morph, close, shown, setPictureFailed, takeLanding, takeReturn } = stage;

  // The focus goes in once the dialog has its name: to the title field, its text selected, for
  // Rename… in the card's menu, or to the offer of a title. What is behind goes inert after that (useWholeWindow.ts).
  useLayoutEffect(() => {
    const landing = id ? takeLanding() : null;
    if (!landing) return;
    const title =
      landing === "title"
        ? document.querySelector<HTMLElement>(
            ".sq-shell-inspector-title, .sq-shell-inspector [data-offer='title']",
          )
        : null;
    if (title instanceof HTMLTextAreaElement) {
      title.focus();
      title.select();
    } else if (title) title.click();
    else morph.current?.focus();
  }, [id, takeLanding, morph]);

  // A missing file's picture is faded and gray.
  const missing = id !== null && files.missing.has(id);
  useLayoutEffect(() => {
    if (id) morph.current?.image?.toggleAttribute("data-missing", missing);
  }, [id, missing, morph]);
  // A saved page can be as white as the ground it stands on: its picture keeps the card's edge.
  const { way } = stage;
  const paper = item ? paperOf(item, way) : undefined;
  const webpage = !!item && (isPage(item) || (!!paper && !isSvg(item)));
  useLayoutEffect(() => {
    if (id) morph.current?.image?.toggleAttribute("data-webpage", webpage);
  }, [id, webpage, morph]);
  // The tile a logo has on its card comes along with it.
  const tile = tileOf(item?.color);
  useLayoutEffect(() => {
    const img = id ? morph.current?.image : null;
    if (!img) return;
    img.toggleAttribute("data-tile", tile !== undefined);
    img.style.setProperty("--sq-tile-color", tile ?? null);
  }, [id, tile, morph]);

  // The picture failed for good: the focus address and then the card's. Its file may have gone, so
  // that is asked again. Looked at once the event is over: by then the morph's own handler has
  // asked for the card's address, and an image still loading is not complete.
  const { refused } = files;
  useEffect(() => {
    const img = id ? morph.current?.image : null;
    const failed = () => {
      // A save with no picture has no address here, which an image tells as a failure too.
      if (!img?.getAttribute("src")) return;
      const now = shown();
      if (now) refused([now]);
      setTimeout(() => {
        if (!img?.complete || img.naturalWidth > 0 || img.onerror !== null) return;
        if (now && shown() === now) setPictureFailed(now);
      });
    };
    img?.addEventListener("error", failed);
    // It was asked for before this was listening, and a core that has none says so at once.
    if (img?.complete && img.naturalWidth === 0) failed();
    return () => img?.removeEventListener("error", failed);
  }, [id, morph, shown, refused, setPictureFailed]);

  // Its file found again: the full size shows.
  const showFull = useEffectEvent((ids: readonly ItemID[]) => {
    const full = item && item.id === shown() && ids.includes(item.id) && mediaOf(item, "focus");
    const img = morph.current?.image;
    if (img && full) img.src = full;
  });
  const { own } = files;
  useEffect(() => own?.onFound((ids) => showFull(ids)), [own]);

  // A picture that would take too much memory is never sent here: it is a file that opens elsewhere.
  const { isTooLarge } = p;
  const failed = item?.kind === "image" && stage.pictureFailed === item.id ? item.id : null;
  const [tooLarge, setTooLarge] = useState<ItemID | null>(null);
  useEffect(() => {
    if (!failed || !isTooLarge) return;
    let gone = false;
    isTooLarge(failed)
      .then((yes) => !gone && yes && setTooLarge(failed))
      .catch(() => {});
    return () => {
      gone = true;
    };
  }, [failed, isTooLarge]);
  const kept = failed !== null && tooLarge === failed;

  // A save with no picture opens as what it is: a note's words, a link's address, a file's type and
  // name. A missing file's panel wins over every page.
  // A PDF whose pages are counted is read, also where its own picture had not come as it opened.
  const read = !!paper && p.pageMedia !== undefined;
  const page =
    item && !missing && !read
      ? kept
        ? filePage(item)
        : pageOf(
            item,
            !mediaOf(item, "card", p.size) ||
              stage.pictureFailed === item.id ||
              !!grid.current?.showsWords(item.id, item),
          )
      : null;
  const { openFile, defaultApp, onReveal, onKeepInSight } = p;
  const file = useMemo<PageFile>(
    () =>
      id
        ? {
            open: openFile && (() => openFile(id)),
            app: defaultApp && (() => defaultApp(id)),
            reveal: onReveal && (() => void onReveal(id)),
          }
        : {},
    [id, openFile, defaultApp, onReveal],
  );
  const visits = useSyncExternalStore(p.pictures?.board.subscribe ?? never, () =>
    p.pictures?.board.get(),
  );
  const { pictures } = p;
  const picture: PagePicture | undefined =
    pictures && visits && wantsPicture(item)
      ? {
          visiting: visits.waiting.has(item.id)
            ? visits.alone.has(item.id)
              ? "alone"
              : "among"
            : null,
          why: visits.why.get(item.id),
          get: () => pictures.get(item),
          stop: () => pictures.stop(item.id),
        }
      : undefined;
  const stagePage: StagePage | undefined = page
    ? {
        page,
        file,
        ...(kept ? { why: TOO_LARGE } : {}),
        onOpenLink: openAddress,
        picture,
        ...(item?.kind === "note" && p.onNote
          ? { note: { text: item.note ?? "", key: item.id, onSave: p.onNote } }
          : {}),
      }
    : undefined;
  // A save that became a page after it opened steps and closes as a page does, its card in place,
  // never a blank place under a picture that is not there.
  const paged = page !== null;
  useLayoutEffect(() => {
    if (id && paged) morph.current?.standStill();
  }, [id, paged, morph]);

  // The other way about: a link that is open gets its page's picture. It is shown anew, for the stage
  // was laid out for a save without one; and the button that asked for it goes, with the focus on it.
  const { show } = stage;
  const wasPaged = useRef<ItemID | null>(null);
  const shownAnew = useEffectEvent(() => {
    if (item) show(item.id, item);
    if (focusIsFree(".sq-morph")) morph.current?.focus();
  });
  useLayoutEffect(() => {
    const came = id !== null && !paged && wasPaged.current === id;
    wasPaged.current = paged ? id : null;
    // Before the frame is drawn, and after this render: the grid draws at once what is asked of it.
    if (came) queueMicrotask(() => shownAnew());
  }, [id, paged]);

  // The item's size as stated: 0 by 0 when unknown, which the zoom model sizes itself (the grid's
  // natural size would make it a 1 px file).
  const { frame: framed, stated } = stage;
  const statedSize = useCallback(
    (of: ItemID): Size => {
      const rows = grid.current?.controller.rows;
      const row = rows?.rows[rows.indexOf(of)];
      const own = stated(of);
      // The row of a link that has just got its picture does not know of it yet.
      if (row && (row[1] > 0 || !own?.w)) return { w: row[1], h: row[2], paper: own?.paper };
      return own ?? { w: 0, h: 0 };
    },
    [grid, stated],
  );
  // The flight keeps the options it was first given, so all of these must read what is so now.
  const { openingRoom } = p;
  const flight = useMemo<MorphOptions>(
    () => ({
      targetRect: (_natural, view, of) => {
        const frame = framed();
        return openingRect(ownSize(statedSize(of as ItemID)), {
          ...view,
          left: frame?.left,
          margin: frame?.margin,
          inspector: frame ? (frame.right ?? 0) : openingRoom(),
        });
      },
      // The card is hidden while its image flies, and a hidden card cannot take the focus.
      onSettled: (open) => {
        if (open || !takeReturn()) return;
        // WebKit can leave the focus on the hidden layer (or a field in it), not the body.
        if (focusIsFree(".sq-morph")) grid.current?.focus();
      },
    }),
    [statedSize, framed, openingRoom, takeReturn, grid],
  );
  const frame = way.frame?.();

  return (
    <FocusMorphLayer<ItemID>
      ref={morph}
      host={stage.cards}
      options={flight}
      label={item ? (way.label ?? spokenLabel)(item) : "Item"}
      open={id !== null}
      beside={!!frame?.left}
      onDismiss={frame ? undefined : close}
    >
      {id ? (
        <FocusStage
          ref={stage.controls}
          itemKey={id}
          natural={{ ...statedSize(id), paper }}
          pages={
            way.pages && p.pageMedia
              ? { of: stage.pagesOf, url: p.pageMedia.url, version: p.pageMedia.version(id) }
              : undefined
          }
          foundOn={p.foundOn}
          overviewSrc={item ? mediaOf(item, "card") : undefined}
          place={way.place?.(id)}
          frame={frame}
          inspector={frame ? (frame.right ?? 0) : p.room}
          inspectorSwitch={p.inspector}
          onKeepInSight={
            onKeepInSight && id && item && !missing && !kept && canBeInSight(item)
              ? () => onKeepInSight([id])
              : undefined
          }
          item={item}
          picture={() => morph.current}
          onStep={stage.step}
          onDismiss={frame ? undefined : close}
          plays={item && !missing ? mediaOf(item, "play") : undefined}
          file={file}
          missing={missing ? { title: FILE_MISSING_PANEL, onTrash: p.onTrash } : undefined}
          page={stagePage}
          onDragOut={p.onDragOut}
          lift={
            p.lifted && client && item?.trashedAt === undefined
              ? {
                  ...p.lifted,
                  find: (of) => client.call("items.subjects", { id: of }),
                  toast: p.undo.toast,
                }
              : undefined
          }
          details={
            p.client && {
              client: p.client,
              undo: p.undo,
              take: stage.take,
              full: item ? mediaOf(item, "focus") : undefined,
            }
          }
          announce={p.announce}
        />
      ) : null}
      {p.children?.(page?.kind)}
    </FocusMorphLayer>
  );
}
