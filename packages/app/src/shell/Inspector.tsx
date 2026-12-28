// The focused view's Inspector: a label set on the bare ground beside the picture, as a museum sets
// one. The title, where it came from, how it is filed and what could be added, its colors, the
// pictures like it, the boards it is on, the text in it, and the facts at the foot. No card and no rules: space does
// that work, and what an item does not have is not named. Glass comes only while a zoomed picture
// passes under it (the stage marks the view `data-under`). It scrolls as one, facts included.
import type { Collection, Item, ItemID, RGB24, Tag as TagRecord } from "@squurl/api/types";
import type { LibraryStore } from "@squurl/data";
import { useFades } from "@squurl/ui";
import { TextQuote, UserPen } from "lucide-react";
import {
  type ReactElement,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { usePaletteCommands } from "../palette/registry.ts";
import { PointedList } from "../pointed/PointedList.tsx";
import { usePointedOn } from "../pointed/state.ts";
import { useDraft, useGrow } from "./draft.ts";
import type { FocusStageHandle } from "./FocusStage.tsx";
import { leaveField } from "./focus.ts";
import type { FocusPage } from "./focusPage.ts";
import { type BoardsSource, InspectorBoards } from "./InspectorBoards.tsx";
import { InspectorDescription } from "./InspectorDescription.tsx";
import { InspectorFacts } from "./InspectorFacts.tsx";
import { type InspectorEdits, InspectorFiling } from "./InspectorFiling.tsx";
import { InspectorMaker } from "./InspectorMaker.tsx";
import { InspectorPalette, PaletteWaiting } from "./InspectorPalette.tsx";
import { InspectorSimilar, type SimilarSource } from "./InspectorSimilar.tsx";
import { InspectorSource } from "./InspectorSource.tsx";
import { InspectorText } from "./InspectorText.tsx";
import { cleanName, itemName } from "./labels.ts";
import { makerOf } from "./maker.ts";
import { shownPalette } from "./paletteValue.ts";
import { type Saving, saveDescription } from "./saveDescription.ts";
import { saveMaker } from "./saveMaker.ts";

/** The label sets itself line by line as the view opens; after this it is set (shell.css). */
const SETTING_MS = 700;

export interface InspectorProps {
  item: Item | null;
  collections: readonly Collection[];
  /** Saves a new title; resolves once the core has it, rejects when it was refused. */
  onRename(title: string): Promise<void>;
  /** Saves the note (null clears it); resolves once the core has it, rejects when refused. */
  onNote(note: string | null): Promise<void>;
  /** What a changed description or maker is saved with. */
  saving: Saving;
  /** The words the save was looked for with, "" without. */
  search: string;
  /** Every tag in the library, for the tag field's list. */
  tags: readonly TagRecord[];
  /** Tag and collection edits: each resolves once the core has it, rejects when refused. */
  edits: InspectorEdits;
  /** Shows the item's file in Finder; only where the host can (the Mac app). */
  onReveal?: ((id: ItemID) => Promise<void>) | undefined;
  /** Takes the item out of the Trash. */
  onRestore?: (() => Promise<unknown>) | undefined;
  /** The item's file is missing (lane MF1): its line says so. */
  fileMissing?: boolean | undefined;
  /** The shell's library, for the text read in its pictures. */
  library?: LibraryStore | null | undefined;
  /** "More Like This" (round 14); absent: no section. */
  similar?: SimilarSource | undefined;
  /** The boards it is on; absent: no section. */
  boards?: BoardsSource | undefined;
  /** For the Inspector button's aria-controls. */
  id?: string | undefined;
  /** Hidden it keeps its fields and what is typed in them, out of sight and reach. */
  shown: boolean;
  /** Shows it while the view is open. */
  onShow(): void;
  /** What stands on the stage in place of a picture: what it says there is not said here again. */
  page?: FocusPage["kind"] | undefined;
  /** A color's "Show Items of This Color" (round 14): the grid under that Color chip. */
  onShowColor?: ((color: RGB24) => void) | undefined;
  /** Everything by the maker of what is shown. */
  onShowMaker?: ((name: string) => void) | undefined;
  /** The stage beside it, whose lens picks any color from the picture; absent, no word of it. */
  stage?: RefObject<FocusStageHandle | null> | undefined;
}

export function Inspector({
  item,
  collections,
  onRename,
  onNote,
  saving,
  search,
  tags,
  edits,
  onReveal,
  onRestore,
  fileMissing,
  library,
  similar,
  boards,
  id,
  shown,
  onShow,
  page,
  onShowColor,
  onShowMaker,
  stage,
}: InspectorProps): ReactElement {
  const palette = item ? shownPalette(item) : null;
  const pointed = usePointedOn(stage);
  // A page says its own name: a title shows here only when the item has one, or when asked for.
  const [titling, setTitling] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed by the item.
  useLayoutEffect(() => setTitling(false), [item?.id]);
  const [describing, setDescribing] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed by the item.
  useLayoutEffect(() => setDescribing(false), [item?.id]);
  const [crediting, setCrediting] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed by the item.
  useLayoutEffect(() => setCrediting(false), [item?.id]);
  const made = !!item && !!makerOf(item);
  usePaletteCommands([
    {
      id: "focus.maker",
      label: made ? "Edit Maker" : "Add Maker",
      keywords: ["author", "artist", "credit", "by", "who made it"],
      icon: UserPen,
      available: () => item !== null,
      run: () => {
        onShow();
        setCrediting(true);
      },
    },
    {
      id: "focus.description",
      label: item?.description ? "Edit Description" : "Write Description",
      keywords: ["describe", "sentence", "caption", "alt", "what it shows"],
      icon: TextQuote,
      available: () => item?.analysis !== undefined,
      run: () => {
        onShow();
        setDescribing(true);
      },
    },
  ]);
  const titled = page === undefined || titling || !!cleanName(item?.title);

  const [setting, setSetting] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setSetting(false), SETTING_MS);
    return () => clearTimeout(timer);
  }, []);

  const scroller = useRef<HTMLDivElement>(null);
  useFades(scroller, FADES);
  // Another item starts at its title.
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed by the item.
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0;
  }, [item?.id]);

  return (
    <aside
      className="sq-shell-inspector"
      aria-label="Inspector"
      id={id}
      data-hidden={shown ? undefined : ""}
      data-setting={setting ? "" : undefined}
    >
      <div
        className="sq-glass sq-inspector-glass"
        data-material="overlay"
        data-shape="float"
        aria-hidden="true"
      />
      <div className="sq-shell-inspector-body" ref={scroller}>
        {titled ? (
          <Title
            item={item}
            fresh={titling}
            onRename={onRename}
            onLeftEmpty={(byKey) => {
              setTitling(false);
              if (byKey)
                requestAnimationFrame(() =>
                  scroller.current?.querySelector<HTMLElement>("[data-offer='title']")?.focus(),
                );
            }}
          />
        ) : null}
        {item ? (
          <>
            <InspectorMaker
              key={`${item.id}/maker`}
              item={item}
              writing={crediting}
              onWriting={setCrediting}
              onShow={onShowMaker}
              onSave={(name) => saveMaker(saving, item.id, name)}
            />
            <InspectorSource item={item} addressOnStage={page === "link"} />
            <InspectorFiling
              item={item}
              collections={collections}
              tags={tags}
              edits={edits}
              onNote={onNote}
              title={titled ? undefined : () => setTitling(true)}
              maker={made || crediting ? undefined : () => setCrediting(true)}
              pointed={pointed}
            />
            {pointed ? <PointedList key={item.id} item={item} pointed={pointed} /> : null}
            {palette ? (
              <InspectorPalette
                itemId={item.id}
                palette={palette}
                onShowColor={onShowColor}
                stage={stage}
              />
            ) : item.analysis === "pending" ? (
              <PaletteWaiting />
            ) : null}
            {similar ? <InspectorSimilar item={item} source={similar} /> : null}
            {boards ? <InspectorBoards item={item} source={boards} /> : null}
            <InspectorDescription
              key={`${item.id}/description`}
              item={item}
              search={search}
              writing={describing}
              onWriting={setDescribing}
              onSave={(words) => saveDescription(saving, item.id, words)}
            />
            <InspectorText item={item} library={library} />
            <InspectorFacts
              item={item}
              fileOnStage={page === "file"}
              onReveal={onReveal}
              onRestore={onRestore}
              fileMissing={fileMissing}
            />
          </>
        ) : null}
      </div>
    </aside>
  );
}

/**
 * The title, edited in place as a field styled like the title. It wraps but stays one value: a line
 * break typed or pasted becomes a space, and Return commits. With no title of its own, the field
 * shows the name its card goes by (lane IN1); "Untitled" only when nothing names it.
 */
function Title({
  item,
  fresh,
  onRename,
  onLeftEmpty,
}: {
  item: Item | null;
  /** The person asked for a title: the field takes focus. */
  fresh: boolean;
  onRename(title: string): Promise<void>;
  /** Left with no words in it, by Escape or otherwise. */
  onLeftEmpty(byKey: boolean): void;
}): ReactElement {
  const title = useDraft(item?.title ?? "", item?.id, (text) => {
    const next = text.trim();
    return next === (item?.title ?? "") ? Promise.resolve() : onRename(next);
  });
  const named = item ? cleanName(itemName(item)) : "";
  // Empty, the field is as tall as its placeholder: a new item's name is measured again too.
  const grow = useGrow(title.text || named);
  return (
    <textarea
      ref={grow}
      className="sq-shell-inspector-title"
      aria-label="Title"
      placeholder={fresh ? "Add a title" : named || "Untitled"}
      data-named={named && !fresh ? "" : undefined}
      // biome-ignore lint/a11y/noAutofocus: only a title the person just asked for.
      autoFocus={fresh}
      rows={1}
      value={title.text}
      maxLength={500}
      spellCheck={false}
      onChange={(e) => title.set(e.target.value.replace(/[\r\n]+/g, " "))}
      onFocus={title.begin}
      onBlur={() => {
        void title.commit();
        if (title.text.trim() === "") onLeftEmpty(false);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          leaveField(e.currentTarget);
        } else if (e.key === "Escape") {
          e.stopPropagation();
          title.cancel();
          leaveField(e.currentTarget);
          if (!item?.title) onLeftEmpty(true);
        }
      }}
    />
  );
}

/** How far in from its top and its foot the label fades at most. */
const FADES = { above: 28, below: 56 };
