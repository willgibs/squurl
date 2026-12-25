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
} from "react";
import { FocusMorphLayer, type GridHandle } from "../grid/index.ts";
import type { MorphOptions } from "../grid/morph.ts";
import type { OpensIn } from "../host.ts";
import { usePart } from "../lazy.ts";
import { openAddress } from "./address.ts";
import { isSvg } from "./details.ts";
import type { InspectorSwitch } from "./FocusCorner.tsx";
import type { PageFile, PageNote } from "./FocusPage.tsx";
import type { StagePage } from "./FocusStage.tsx";
import { focusIsFree } from "./focus.ts";
import { type FocusPage, pageOf } from "./focusPage.ts";
import { itemLabel } from "./labels.ts";
import type { MediaOf, PageMedia } from "./media.ts";
import { FILE_MISSING_PANEL } from "./messages.ts";
import { focusStagePart } from "./parts.ts";
import type { StageDrag } from "./useDragOut.ts";
import type { FileCheck } from "./useMissingFiles.ts";
import { paperOf, type Stage } from "./useStage.ts";
import type { UndoLog } from "./useUndoLog.ts";
import type { CardSize } from "./views.ts";
import { openingRect, type Size } from "./zoom.ts";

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
  /** The Inspector's button, beside Close. */
  inspector: InspectorSwitch;
  /** What the host can do with an original; each is absent where it cannot. */
  openFile: ((id: ItemID) => void) | undefined;
  defaultApp: ((id: ItemID) => Promise<OpensIn>) | undefined;
  onReveal: ((id: ItemID) => Promise<void>) | undefined;
  onNote: PageNote["onSave"];
  /** Moves the save shown to the Trash, offered where its file is missing. */
  onTrash(): void;
  /** The save shown is dragged into another app; absent where the host cannot carry it. */
  onDragOut: StageDrag | undefined;
  /** For what is changed on the picture itself, its details. */
  client: CoreClient;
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
  const { id, item, morph, close, shown, setPictureFailed, takeLanding, takeReturn } = stage;
  const FocusStage = usePart(focusStagePart, id !== null);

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
      const now = shown();
      if (now) refused([now]);
      setTimeout(() => {
        if (!img?.complete || img.naturalWidth > 0 || img.onerror !== null) return;
        if (now && shown() === now) setPictureFailed(now);
      });
    };
    img?.addEventListener("error", failed);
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

  // A save with no picture opens as what it is: a note's words, a link's address, a file's type and
  // name. A missing file's panel wins over every page.
  // A PDF whose pages are counted is read, also where its own picture had not come as it opened.
  const read = !!paper && p.pageMedia !== undefined;
  const page =
    item && !missing && !read
      ? pageOf(
          item,
          !mediaOf(item, "card", p.size) ||
            stage.pictureFailed === item.id ||
            !!grid.current?.showsWords(item.id),
        )
      : null;
  const { openFile, defaultApp, onReveal } = p;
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
  const stagePage: StagePage | undefined = page
    ? {
        page,
        file,
        onOpenLink: openAddress,
        ...(item?.kind === "note"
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

  // The item's size as stated: 0 by 0 when unknown, which the zoom model sizes itself (the grid's
  // natural size would make it a 1 px file).
  const { frame: framed, stated } = stage;
  const statedSize = useCallback(
    (of: ItemID): Size => {
      const rows = grid.current?.controller.rows;
      const row = rows?.rows[rows.indexOf(of)];
      const own = stated(of);
      return row ? { w: row[1], h: row[2], paper: own?.paper } : (own ?? { w: 0, h: 0 });
    },
    [grid, stated],
  );
  // The flight keeps the options it was first given, so all of these must read what is so now.
  const { openingRoom } = p;
  const flight = useMemo<MorphOptions>(
    () => ({
      targetRect: (_natural, view, of) => {
        const frame = framed();
        return openingRect(statedSize(of as ItemID), {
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
      label={item ? (way.label ?? itemLabel)(item) : "Item"}
      open={id !== null}
      beside={!!frame?.left}
      onDismiss={frame ? undefined : close}
    >
      {id && FocusStage ? (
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
          item={item}
          picture={() => morph.current}
          onStep={stage.step}
          onDismiss={frame ? undefined : close}
          plays={item && !missing ? mediaOf(item, "play") : undefined}
          file={file}
          missing={missing ? { title: FILE_MISSING_PANEL, onTrash: p.onTrash } : undefined}
          page={stagePage}
          onDragOut={p.onDragOut}
          details={{
            client: p.client,
            undo: p.undo,
            take: stage.take,
            full: item ? mediaOf(item, "focus") : undefined,
          }}
          announce={p.announce}
        />
      ) : null}
      {p.children?.(page?.kind)}
    </FocusMorphLayer>
  );
}
