import {
  type ReactElement,
  type ReactNode,
  type Ref,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Button } from "./Button.tsx";
import { libraryPath, middleTruncatePath } from "./path.ts";

export interface GeneralPageProps {
  /** The page heading, where focus starts. */
  headingRef?: Ref<HTMLHeadingElement>;
  /** The library folder's path as the core gives it (`~` for home); null until known. */
  location: string | null;
  /** "Show in Finder" for the library folder; absent where the host cannot show it. */
  onShowLocation?: (() => void) | undefined;
  /** What the library holds: "1,284 items, 38 in the Inbox · originals and previews". */
  contents: string | null;
  /** How large the library folder is ("4.2 GB"); null until it is measured. */
  size: string | null;
  /** How long the Trash keeps an item ("30 days"). */
  trashAfter: string;
  /** How long agent activity is kept ("30 days"). */
  activityFor: string;
}

/** One row of a Settings group: a title, a line under it, and what sits at its end. */
function SettingsRow({
  title,
  detail,
  end,
}: {
  title: string;
  detail?: ReactNode;
  end?: ReactNode;
}): ReactElement {
  return (
    <div className="sq-settings-row">
      <div className="sq-settings-row-text">
        <span className="sq-settings-row-title">{title}</span>
        {detail ? <span className="sq-settings-row-detail">{detail}</span> : null}
      </div>
      {end}
    </div>
  );
}

/**
 * A path from outside, on one line: cleaned of invisible and direction-changing characters,
 * isolated from the line's direction, shortened in the middle to the width it has, and whole in
 * its tooltip and for a screen reader.
 */
function PathText({ path }: { path: string }): ReactElement {
  const full = libraryPath(path);
  const ref = useRef<HTMLSpanElement>(null);
  const [shown, setShown] = useState(full);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const width = el.clientWidth;
      const ctx = document.createElement("canvas").getContext("2d");
      if (!ctx || width <= 0) return setShown(full);
      ctx.font = getComputedStyle(el).font;
      setShown(middleTruncatePath(full, (t) => ctx.measureText(t).width <= width));
    };
    measure();
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    let live = true;
    void document.fonts?.ready.then(() => {
      if (live) measure();
    });
    return () => {
      live = false;
      ro?.disconnect();
    };
  }, [full]);
  return (
    <bdi ref={ref} className="sq-settings-path" dir="ltr" title={full}>
      <span aria-hidden="true">{shown}</span>
      <span className="sq-visually-hidden">{full}</span>
    </bdi>
  );
}

/**
 * Settings → General (board R11-4, w1): where the library lives and how large it is, and how long
 * Squurl keeps what is removed. The thirty days are fixed, so they are plain values, not menus.
 * NOT BUILT: the Updates group (updates do not exist yet).
 */
export function GeneralPage(props: GeneralPageProps): ReactElement {
  const id = useId();
  return (
    <section className="sq-settings-page" aria-labelledby={id}>
      <header className="sq-settings-page-header">
        <h1 id={id} ref={props.headingRef} tabIndex={-1} className="sq-agents-title">
          General
        </h1>
        <p className="sq-agents-lede">
          Where your library lives and how long Squurl keeps what you remove.
        </p>
      </header>
      <h2 className="sq-agents-h2">Library</h2>
      <div className="sq-agents-panel">
        <SettingsRow
          title="Location"
          detail={props.location ? <PathText path={props.location} /> : null}
          end={
            props.onShowLocation ? (
              <Button
                size="sm"
                onClick={(e) => {
                  // A double click shows the folder once: its second click is not another.
                  if (e.detail <= 1) props.onShowLocation?.();
                }}
                onKeyDown={(e) => {
                  // A held Return shows it once: the keys it repeats are not more clicks.
                  if (e.repeat && (e.key === "Enter" || e.key === " ")) e.preventDefault();
                }}
              >
                Show in Finder
              </Button>
            ) : null
          }
        />
        <SettingsRow
          title="Size"
          detail={props.contents}
          end={props.size ? <span className="sq-settings-value">{props.size}</span> : null}
        />
      </div>
      <h2 className="sq-agents-h2">Keeping</h2>
      <div className="sq-agents-panel">
        <SettingsRow
          title="Delete items in the Trash after"
          detail="Counted from the day each item was moved there."
          end={<span className="sq-settings-value">{props.trashAfter}</span>}
        />
        <SettingsRow
          title="Keep agent activity for"
          detail="What apps did, on the Agents page, for undo and review."
          end={<span className="sq-settings-value">{props.activityFor}</span>}
        />
      </div>
    </section>
  );
}
