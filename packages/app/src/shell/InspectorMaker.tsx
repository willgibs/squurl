// Who made it, under the title as on a museum's label: "by" and the name. A press on the name shows
// everything by them; the pencil beside it, there for a pointer on the line and for the keyboard, turns
// the name into a field where it stands. With nobody named there is no line, only the offer to add one.
import type { Item } from "@squurl/api/types";
import { Icon, Tooltip } from "@squurl/ui";
import { Pencil } from "lucide-react";
import { type ReactElement, useRef } from "react";
import { useDraft, useGrow } from "./draft.ts";
import { leaveField } from "./focus.ts";
import { MAKER_MAX, makerOf } from "./maker.ts";

export function InspectorMaker(p: {
  item: Item;
  /** The name is being written. */
  writing: boolean;
  onWriting(on: boolean): void;
  /** Everything by the one named; absent, the name is only text. */
  onShow?: ((name: string) => void) | undefined;
  onSave(name: string | null): Promise<void>;
}): ReactElement | null {
  const line = useRef<HTMLParagraphElement>(null);
  const name = makerOf(p.item);
  if (!name && !p.writing) return null;
  const leave = (byKey: boolean) => {
    p.onWriting(false);
    // Back to the pencil, or to what can be added where nobody is named.
    if (byKey) {
      const label = line.current?.closest(".sq-shell-inspector-body");
      requestAnimationFrame(() =>
        label?.querySelector<HTMLElement>("[data-edit='maker'], [data-offer]")?.focus(),
      );
    }
  };
  return (
    <p className="sq-inspector-maker" data-writing={p.writing || undefined} ref={line}>
      <span>by</span>
      {p.writing ? (
        <MakerField item={p.item} onSave={p.onSave} onLeave={leave} />
      ) : (
        <>
          {p.onShow ? (
            <Tooltip content="Show Items by This Maker">
              <button
                type="button"
                className="sq-unbutton sq-shell-link sq-reach"
                onClick={(e) => e.detail <= 1 && p.onShow?.(name)}
              >
                <bdi>{name}</bdi>
              </button>
            </Tooltip>
          ) : (
            <span className="sq-inspector-made">
              <bdi>{name}</bdi>
            </span>
          )}
          <Tooltip content="Edit Maker">
            <button
              type="button"
              className="sq-unbutton sq-inspector-edit sq-reach"
              data-edit="maker"
              aria-label="Edit Maker"
              onClick={(e) => e.detail <= 1 && p.onWriting(true)}
            >
              <Icon icon={Pencil} size={14} />
            </button>
          </Tooltip>
        </>
      )}
    </p>
  );
}

function MakerField(p: {
  item: Item;
  onSave(name: string | null): Promise<void>;
  onLeave(byKey: boolean): void;
}): ReactElement {
  const stored = p.item.author ?? "";
  const byKey = useRef(false);
  const draft = useDraft(stored, p.item.id, (text) => {
    const next = text.trim();
    return next === stored ? Promise.resolve() : p.onSave(next || null);
  });
  const grow = useGrow(draft.text);
  return (
    <textarea
      ref={grow}
      aria-label="Maker"
      placeholder="Who made it"
      // biome-ignore lint/a11y/noAutofocus: only what the person just asked to write.
      autoFocus
      rows={1}
      value={draft.text}
      maxLength={MAKER_MAX}
      spellCheck={false}
      onChange={(e) => draft.set(e.target.value.replace(/[\r\n]+/g, " "))}
      onFocus={(e) => {
        draft.begin();
        e.currentTarget.select();
      }}
      onBlur={() => {
        // Refused, the words stay in the field, and the toast says why.
        void draft.commit().then(() => p.onLeave(byKey.current));
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          byKey.current = true;
          leaveField(e.currentTarget);
        } else if (e.key === "Escape") {
          e.stopPropagation();
          byKey.current = true;
          draft.cancel();
          leaveField(e.currentTarget);
        }
      }}
    />
  );
}
