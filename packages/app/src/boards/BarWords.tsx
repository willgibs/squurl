// How words on a board look, in the bar: while they are typed, and when texts are chosen.

import type { BoardTextPatch } from "@squurl/api/types";
import type { BoardDoc, BoardViewState } from "@squurl/canvas";
import { FACES } from "@squurl/canvas";
import type { ItemRecords } from "@squurl/data";
import { Button, Divider, Icon, IconButton, Popover, PopoverTrigger, Tooltip } from "@squurl/ui";
import { Bold, ChevronDown, TextAlignStart } from "lucide-react";
import type { ReactElement } from "react";
import { BarMenu, type BarState, Choice } from "./BarParts.tsx";
import { ColorChoice } from "./ColorChoice.tsx";
import { FACE_ROWS, SIZE_ROWS, TEXT_ALIGN_ROWS } from "./rows.ts";

export function BarWords(p: {
  bar: BarState;
  look: Pick<BoardViewState, "words" | "mixed">;
  doc: BoardDoc;
  records: ItemRecords;
}): ReactElement {
  const { bar, look, doc, records } = p;
  const { view, folded } = bar;
  const { words, mixed } = look;
  // Several texts that differ in something have no one answer to it.
  const is = <K extends "face" | "size" | "align" | "color">(key: K) =>
    mixed.includes(key) ? undefined : words[key];
  const [face, size, align] = [is("face"), is("size"), is("align")];
  const faceName = FACE_ROWS.find(([id]) => id === face)?.[1] ?? "Mixed";
  const [, sizeName = "Mixed", letter = "–"] = SIZE_ROWS.find(([id]) => id === size) ?? [];
  const aligned = TEXT_ALIGN_ROWS.find(([id]) => id === align);
  const bold = words.bold && !mixed.includes("bold");
  const color = is("color");
  // Colors can be tried one after another on words that are chosen. While words are typed the
  // choice goes with the first, as the menus do, and the typing goes on.
  const pick = (patch: BoardTextPatch) => {
    view.style(patch);
    if (view.state.editing) bar.menu("words-color").onOpenChange(false);
  };
  const inks = mixed.includes("color") || mixed.includes("muted");
  return (
    <>
      <BarMenu
        bar={bar}
        name="face"
        label="Font"
        align="start"
        button={
          <Button
            variant="quiet"
            className="sq-board-face"
            data-tight={folded("face") || undefined}
            aria-label={`Font: ${faceName}`}
          >
            <span style={face && { fontFamily: FACES[face] }}>
              {folded("face") ? "Ag" : faceName}
            </span>
            <Icon icon={ChevronDown} size={14} />
          </Button>
        }
      >
        {FACE_ROWS.map(([id, label]) => (
          <Choice
            key={id}
            on={face === id}
            lead={
              <span className="sq-board-face-mark" style={{ fontFamily: FACES[id] }}>
                Ag
              </span>
            }
            onClick={() => view.style({ face: id })}
          >
            {label}
          </Choice>
        ))}
      </BarMenu>
      <Divider />
      {folded("sizes") ? (
        <BarMenu
          bar={bar}
          name="size"
          label="Size"
          button={
            <Button
              variant="quiet"
              className="sq-board-face"
              data-tight=""
              aria-label={`Size: ${sizeName}`}
            >
              {letter}
              <Icon icon={ChevronDown} size={14} />
            </Button>
          }
        >
          {SIZE_ROWS.map(([id, label]) => (
            <Choice key={id} on={size === id} onClick={() => view.style({ size: id })}>
              {label}
            </Choice>
          ))}
        </BarMenu>
      ) : (
        // biome-ignore lint/a11y/useSemanticElements: a fieldset draws its own frame.
        <span
          role="group"
          aria-label="Size"
          className="sq-board-sizes"
          data-tight={folded("face") || undefined}
        >
          {SIZE_ROWS.map(([id, label, short]) => (
            <Tooltip key={id} content={label} side="top">
              <button
                type="button"
                className="sq-unbutton sq-board-tool"
                aria-label={label}
                aria-pressed={size === id}
                onClick={() => view.style({ size: id })}
              >
                {short}
              </button>
            </Tooltip>
          ))}
        </span>
      )}
      <Divider />
      <Tooltip content="Bold" keys={["⌘", "B"]} side="top">
        <IconButton
          label="Bold"
          aria-pressed={bold}
          aria-keyshortcuts="Meta+B"
          onClick={() => view.style({ bold: !bold })}
        >
          <Icon icon={Bold} />
        </IconButton>
      </Tooltip>
      <BarMenu
        bar={bar}
        name="text-align"
        label="Align Text"
        says={`Align Text: ${aligned?.[1] ?? "Mixed"}`}
        icon={aligned?.[2] ?? TextAlignStart}
      >
        {TEXT_ALIGN_ROWS.map(([id, label, icon]) => (
          <Choice
            key={id}
            on={align === id}
            lead={<Icon icon={icon} />}
            onClick={() => view.style({ align: id })}
          >
            {label}
          </Choice>
        ))}
      </BarMenu>
      <Popover {...bar.menu("words-color")}>
        <Tooltip content="Color" side="top">
          <PopoverTrigger
            render={
              <IconButton label="Color">
                <span
                  className="sq-board-dot"
                  style={{
                    background:
                      color ?? `var(--sq-text-${words.muted && !inks ? "secondary" : "primary"})`,
                  }}
                />
              </IconButton>
            }
          />
        </Tooltip>
        <ColorChoice
          doc={doc}
          records={records}
          value={color}
          onPick={(hex) => pick({ color: hex })}
          ink={{
            now: inks || color ? null : words.muted ? "gray" : "plain",
            onPick: (ink) => pick({ color: null, muted: ink === "gray" }),
          }}
          finalFocus={() => view.keysAt}
        />
      </Popover>
    </>
  );
}
