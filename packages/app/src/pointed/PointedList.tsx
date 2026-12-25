// The details of a picture in the Inspector's label, under its note: a crop of each part with what
// was said of it beside it, in the note's type. A press on a crop goes there and the same press comes
// back; the words are a field where they stand. No heading: the crops say what they are.
import { DETAIL_WORDS_MAX } from "@squurl/api/limits";
import type { Item, ItemDetail } from "@squurl/api/types";
import {
  AgentMark,
  cleanUntrustedText,
  Icon,
  IconButton,
  Menu,
  MenuContent,
  MenuItem,
  MenuTrigger,
} from "@squurl/ui";
import { Ellipsis } from "lucide-react";
import { type ReactElement, useLayoutEffect, useRef, useState } from "react";
import { useDraft } from "../shell/draft.ts";
import { focusIsFree, leaveField } from "../shell/focus.ts";
import { clock } from "../shell/playback.ts";
import type { Size } from "../shell/zoom.ts";
import { CROP, cropOf, frameWords } from "./places.ts";
import {
  byAgent,
  type CropSource,
  type PointedHandle,
  rowsShown,
  type usePointedOn,
} from "./state.ts";

type On = NonNullable<ReturnType<typeof usePointedOn>>;

/** More of its words than this is read in the field. */
const WORDS_MOST = 400;

export function PointedList({ item, pointed }: { item: Item; pointed: On }): ReactElement | null {
  const { on, open, hot, gone, fresh } = pointed;
  const list = useRef<HTMLUListElement>(null);
  // One with neither a picture nor words has nothing to show, until its picture is back.
  const all = (item.details ?? []).filter(
    (d) => d.words || d.place.at !== undefined || on.crop(d) !== null,
  );
  const shown = all.slice(0, rowsShown(all.length, open));

  // One just made shows where it landed.
  useLayoutEffect(() => {
    if (!fresh) return;
    list.current?.querySelector(`[data-detail="${fresh}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [fresh]);

  // The row that goes gives the focus to the one in its place, else to the one before it, else to
  // what adds another.
  const wanted = useRef<{ gone: string; next: string | null } | null>(null);
  const ids = all.map((d) => d.id as string);
  const was = useRef(ids);
  useLayoutEffect(() => {
    was.current = ids;
    const w = wanted.current;
    if (!w || ids.includes(w.gone)) return;
    wanted.current = null;
    // The person has gone on meanwhile.
    if (!focusIsFree(".sq-shell-inspector")) return;
    const row = w.next && list.current?.querySelector<HTMLElement>(`[data-detail="${w.next}"]`);
    const to = row
      ? row.querySelector<HTMLElement>("button, textarea")
      : document.querySelector<HTMLElement>(".sq-shell-inspector [data-offer='detail']");
    to?.focus({ preventScroll: true });
  });
  const remove = (id: string, detail: ItemDetail) => {
    const i = ids.indexOf(id);
    wanted.current = { gone: id, next: ids[i + 1] ?? ids[i - 1] ?? null };
    on.remove(detail.id).catch(() => {
      wanted.current = null;
    });
  };

  if (all.length === 0) return null;
  return (
    <div className="sq-pointed-list">
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops a list's role with its bullets. */}
      <ul ref={list} role="list" aria-label="Details">
        {shown.map((d) => (
          <Row
            key={d.id}
            detail={d}
            on={on}
            source={on.crop(d)}
            can={pointed.can}
            lit={hot === d.id}
            there={gone === d.id}
            onRemove={() => remove(d.id, d)}
          />
        ))}
      </ul>
      {all.length > shown.length || open ? (
        rowsShown(all.length, false) < all.length ? (
          <button
            type="button"
            className="sq-unbutton sq-shell-text-action"
            aria-expanded={open}
            onClick={(e) => e.detail <= 1 && on.unfold(!open)}
          >
            {open ? "Show Less" : `Show All · ${all.length.toLocaleString("en-US")} details`}
          </button>
        ) : null
      ) : null}
    </div>
  );
}

function Row(p: {
  detail: ItemDetail;
  on: PointedHandle;
  source: CropSource | null;
  /** Its frame can be changed. */
  can: boolean;
  lit: boolean;
  there: boolean;
  onRemove(): void;
}): ReactElement {
  const { detail: d, on, there } = p;
  const said = cleanUntrustedText(d.words ?? "", WORDS_MOST);
  const { at } = d.place;
  /** "Adjust Frame" was chosen: its keys come from the picture's view, which has the focus then. */
  const adjusting = useRef(false);
  const name = said || frameWords(d.place);
  const goes = {
    type: "button" as const,
    "aria-pressed": there,
    "aria-label": there ? `Back from the detail: ${name}` : `Go to the detail: ${name}`,
    onClick: (e: { detail: number }) => void (e.detail <= 1 && on.go(d.id)),
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === "Enter" && e.repeat) e.preventDefault();
    },
  };
  return (
    <li
      data-detail={d.id}
      data-lit={p.lit || undefined}
      data-there={there || undefined}
      onPointerEnter={() => on.light(d.id)}
      onPointerLeave={() => on.light(null)}
      onFocus={(e) => e.target.matches(":focus-visible") && on.light(d.id)}
      onBlur={() => on.light(null)}
    >
      {p.source ? (
        <button {...goes} className="sq-unbutton sq-pointed-crop">
          <Cut detail={d} source={p.source} />
        </button>
      ) : at !== undefined ? (
        <button {...goes} className="sq-unbutton sq-pointed-crop sq-pointed-moment">
          {clock(at)}
        </button>
      ) : null}
      <Words detail={d} said={said} onSay={(words) => on.say(d.id, words)} />
      <Menu>
        <MenuTrigger
          render={
            <IconButton label="More" size={24} className="sq-pointed-more">
              <Icon icon={Ellipsis} size={14} />
            </IconButton>
          }
        />
        <MenuContent
          align="end"
          finalFocus={() => {
            if (!adjusting.current) return true;
            adjusting.current = false;
            return false;
          }}
        >
          {p.can && p.source ? (
            <MenuItem
              onClick={() => {
                adjusting.current = true;
                on.adjust(d.id);
              }}
            >
              Adjust Frame
            </MenuItem>
          ) : null}
          <MenuItem onClick={p.onRemove}>Remove Detail</MenuItem>
        </MenuContent>
      </Menu>
    </li>
  );
}

/** The part cut from the whole picture, which every crop shows: it is loaded and decoded once. */
function Cut({ detail, source }: { detail: ItemDetail; source: CropSource }): ReactElement {
  const [failed, setFailed] = useState(false);
  const [own, setOwn] = useState<{ of: string; size: Size } | null>(null);
  const src = failed ? (source.spare ?? source.src) : source.src;
  // What its record does not say, the picture does.
  const known = source.size.w > 0 && source.size.h > 0;
  const size = known || own?.of !== src ? source.size : own.size;
  const { high, picture } = cropOf(detail.place, size);
  return (
    <span className="sq-pointed-cut" style={{ width: CROP.wide, height: high }}>
      <img
        src={src}
        alt=""
        draggable={false}
        style={{
          left: picture.x,
          top: picture.y,
          width: picture.w,
          height: picture.h,
          backgroundColor: source.tile,
        }}
        onLoad={({ currentTarget: { naturalWidth: w, naturalHeight: h } }) => {
          if (!known) setOwn({ of: src, size: { w, h } });
        }}
        onError={() => setFailed(true)}
      />
    </span>
  );
}

/**
 * What was said of it, a field where it stands. At rest the words are cut after four lines; the
 * field lies over them, unseen and in the same type, so a press puts the caret where it is seen.
 */
function Words(p: {
  detail: ItemDetail;
  /** The words as they show. */
  said: string;
  onSay(words: string): Promise<void>;
}): ReactElement {
  const stored = p.detail.words ?? "";
  const draft = useDraft(stored, p.detail.id, (text) => {
    const next = text.trim();
    return next === stored ? Promise.resolve() : p.onSay(next);
  });
  const field = useRef<HTMLTextAreaElement>(null);
  const fit = () => {
    const el = field.current;
    if (!el || document.activeElement !== el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: the text changes the height.
  useLayoutEffect(fit, [draft.text]);
  const agent = byAgent(p.detail);
  return (
    <div className="sq-pointed-said" data-empty={draft.text === "" || undefined}>
      {p.said ? (
        <p aria-hidden="true">
          {agent ? <AgentMark size={12} /> : null}
          {p.said}
        </p>
      ) : agent ? (
        <p aria-hidden="true">
          <AgentMark size={12} />
        </p>
      ) : null}
      <textarea
        ref={field}
        aria-label={agent ? "Words of the detail, by an agent" : "Words of the detail"}
        placeholder="Add words"
        rows={1}
        value={draft.text}
        maxLength={DETAIL_WORDS_MAX}
        data-agent={agent || undefined}
        onChange={(e) => draft.set(e.target.value)}
        onFocus={() => {
          draft.begin();
          fit();
        }}
        onBlur={(e) => {
          e.currentTarget.style.height = "";
          void draft.commit();
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            leaveField(e.currentTarget);
          } else if (e.key === "Escape") {
            e.stopPropagation();
            draft.cancel();
            leaveField(e.currentTarget);
          }
        }}
      />
    </div>
  );
}

/** In the place of the offers while a frame is asked for or in the hand. */
export function PointedAsking({ pointed }: { pointed: On }): ReactElement {
  return (
    <div className="sq-pointed-asking">
      <span>{pointed.hint}</span>
      <button
        type="button"
        className="sq-unbutton"
        onClick={(e) => {
          pointed.on.cancel();
          // By the keys, back to where it was asked for.
          if (e.detail === 0)
            requestAnimationFrame(() =>
              document
                .querySelector<HTMLElement>(".sq-shell-inspector [data-offer='detail']")
                ?.focus(),
            );
        }}
      >
        Cancel
      </button>
    </div>
  );
}
