import {
  type ReactElement,
  type ReactNode,
  type Ref,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { AnyAppRow, type AnyAppRowProps } from "./AnyAppRow.tsx";
import { Button } from "./Button.tsx";
import { Dialog, DialogClose, DialogContent } from "./Dialog.tsx";
import { libraryPath, middleTruncatePath } from "./path.ts";
import { SegmentedControl, type SegmentOption } from "./SegmentedControl.tsx";
import { Switch } from "./Switch.tsx";

export interface GeneralPageProps {
  /** The page heading, where focus starts. */
  headingRef?: Ref<HTMLHeadingElement>;
  /** The library folder's path as the core gives it (`~` for home); null until known. */
  location: string | null;
  /** "Show in Finder" for the library folder; absent where the host cannot show it. */
  onShowLocation?: (() => void) | undefined;
  /** "Open Another Library…"; absent where the host has no panel for one. */
  onOpenAnother?: (() => void) | undefined;
  /** What the library holds: "1,284 items, 38 in the Inbox · originals and previews". */
  contents: string | null;
  /** How large the library folder is ("4.2 GB"), or what stands for it until it is measured. */
  size: string;
  /** The line under "Items in the Trash" ("Deleted 30 days after they were moved there."). */
  trashLine: string;
  /** The line under "Agent activity", its days the contract's. */
  activityLine: string;
  /** The line under "Backups": when the last one was made, or since when and why there is none. */
  backupLine: string;
  /** Other libraries that were left for another, and the way back to each. */
  earlier?: readonly EarlierLibraryView[] | undefined;
  /** The Appearance row (round 16, R16-3): the choice and what a new one does. */
  appearance: { value: AppearanceChoice; onChange: (value: AppearanceChoice) => void };
  /** The Text size row: the sizes offered, in percent; absent where the host has none. */
  textSize?:
    | { sizes: readonly number[]; value: number; onChange: (percent: number) => void }
    | undefined;
  /** The shortcut for Squurl from any app; absent where the host has no such thing. */
  anyApp?: AnyAppRowProps | undefined;
  /** The Updates group (round 16, A); absent, the group is left out. */
  updates?: UpdatesGroupView | undefined;
}

/** The row of a library that was left for another: what it is, and what can be done about it. */
export interface EarlierLibraryView {
  id: string;
  title: string;
  detail: string;
  /** Opens it again; absent while it cannot be opened. */
  onOpen?: (() => void) | undefined;
  /** What "Forget" asks first: nothing else leads back to that library while this one is open. */
  forget: { title: string; text: string; onForget: () => void };
}

function EarlierLibraryRow({ view }: { view: EarlierLibraryView }): ReactElement {
  const [asking, setAsking] = useState(false);
  const { onOpen, forget } = view;
  return (
    <>
      <SettingsRow
        title={view.title}
        detail={view.detail}
        end={
          <span className="sq-settings-actions">
            <OnceButton
              action={{
                label: "Forget…",
                name: `Forget ${view.title}`,
                onPress: () => setAsking(true),
                outline: !!onOpen,
              }}
            />
            {onOpen ? (
              <OnceButton action={{ label: "Open", name: `Open ${view.title}`, onPress: onOpen }} />
            ) : null}
          </span>
        }
      />
      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent
          nested
          title={forget.title}
          description={forget.text}
          actions={
            <>
              <DialogClose render={<Button variant="neutral">Cancel</Button>} />
              <Button
                variant="ink"
                onClick={() => {
                  if (!asking) return;
                  setAsking(false);
                  forget.onForget();
                }}
              >
                Forget
              </Button>
            </>
          }
        />
      </Dialog>
    </>
  );
}

/** How the app looks: as the Mac is set, light or dark. */
export type AppearanceChoice = "system" | "light" | "dark";

const APPEARANCE_OPTIONS: SegmentOption[] = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

/** A button of an update row. */
export interface UpdateActionView {
  label: string;
  onPress: () => void;
  /** Drawn with an outline ("What’s New" beside "Restart to Update"). */
  outline?: boolean;
  disabled?: boolean;
  /** Its name to a screen reader, where several rows have a button of the same label. */
  name?: string;
}

/** The row that says where updates stand. */
export interface UpdateRowView {
  title: string;
  detail: string | null;
  actions: readonly UpdateActionView[];
  /** A check under way: a small spinner where the button would be. */
  busy?: boolean;
}

/** Settings › General › Updates. */
export interface UpdatesGroupView {
  /** The switch "Check for updates automatically"; absent while updates are off. */
  automatic?: { on: boolean; onChange: (on: boolean) => void } | undefined;
  status: UpdateRowView;
  /** The status row comes before the switch (an update waits). */
  statusFirst?: boolean;
}

/** A button that sends a command: once on a double click or a held Return. */
function OnceButton({ action }: { action: UpdateActionView }): ReactElement {
  return (
    <Button
      size="sm"
      variant={action.outline ? "outline" : "neutral"}
      disabled={action.disabled ?? false}
      aria-label={action.name}
      onClick={(e) => {
        if (e.detail <= 1) action.onPress();
      }}
      onKeyDown={(e) => {
        if (e.repeat && (e.key === "Enter" || e.key === " ")) e.preventDefault();
      }}
    >
      {action.label}
    </Button>
  );
}

const MOVE_LINE = "To keep it on another disk, quit Squurl, move it in Finder and open it there.";

const AUTO_TITLE = "Check for updates automatically";
const AUTO_DETAIL = "Once a day. It is the only time Squurl goes online by itself.";

/** The switch row: Ember only on the switch (round 16). */
function AutomaticRow({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  const id = useId();
  return (
    <div className="sq-settings-row">
      <div className="sq-settings-row-text">
        <span id={`${id}-title`} className="sq-settings-row-title">
          {AUTO_TITLE}
        </span>
        <span id={`${id}-detail`} className="sq-settings-row-detail">
          {AUTO_DETAIL}
        </span>
      </div>
      <Switch
        checked={on}
        once
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-detail`}
        onCheckedChange={onChange}
      />
    </div>
  );
}

function UpdatesGroup({ view }: { view: UpdatesGroupView }): ReactElement {
  const { status } = view;
  // What it says as the page opens is read where it stands. What comes of a press on it is heard.
  const [asked, setAsked] = useState(false);
  const row = (
    <div
      className="sq-settings-row sq-settings-update"
      aria-live={asked ? "polite" : "off"}
      onClickCapture={() => setAsked(true)}
    >
      <div className="sq-settings-row-text">
        <span className="sq-settings-row-title">{status.title}</span>
        {status.detail ? <span className="sq-settings-row-detail">{status.detail}</span> : null}
      </div>
      {status.busy ? (
        <span className="sq-settings-spinner" aria-hidden="true" />
      ) : status.actions.length > 0 ? (
        <span className="sq-settings-actions">
          {status.actions.map((a) => (
            <OnceButton key={a.label} action={a} />
          ))}
        </span>
      ) : null}
    </div>
  );
  const auto = view.automatic ? <AutomaticRow {...view.automatic} /> : null;
  return (
    <>
      <h2 className="sq-agents-h2">Updates</h2>
      <div className="sq-agents-panel">
        {view.statusFirst ? row : auto}
        {view.statusFirst ? auto : row}
      </div>
    </>
  );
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

function TextSizeRow(p: NonNullable<GeneralPageProps["textSize"]>): ReactElement {
  return (
    <SettingsRow
      title="Text size"
      end={
        <SegmentedControl
          label="Text size"
          options={p.sizes.map((percent) => ({ value: String(percent), label: `${percent}%` }))}
          value={String(p.value)}
          onValueChange={(v) => p.onChange(Number(v))}
        />
      }
    />
  );
}

/**
 * A path from outside, on one line: cleaned of invisible and direction-changing characters,
 * isolated from the line's direction, shortened in the middle to the width it has, and whole in
 * its tooltip and for a screen reader.
 */
export function PathText({ path }: { path: string }): ReactElement {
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
 * Settings → General (round 16, R16-3): Appearance in a box with no heading, where the library
 * lives and how large it is, how long Squurl keeps what is removed (the contract's days, so plain
 * lines, not menus), then Updates (the ready row first while an update waits, round 18).
 */
export function GeneralPage(props: GeneralPageProps): ReactElement {
  const id = useId();
  const { onShowLocation, onOpenAnother } = props;
  return (
    <section className="sq-settings-page" aria-labelledby={id}>
      <header className="sq-settings-page-header">
        <h1 id={id} ref={props.headingRef} tabIndex={-1} className="sq-agents-title">
          General
        </h1>
        <p className="sq-agents-lede">
          How Squurl looks, where your library lives, and how Squurl stays up to date.
        </p>
      </header>
      <div className="sq-agents-panel">
        <SettingsRow
          title="Appearance"
          end={
            <SegmentedControl
              label="Appearance"
              options={APPEARANCE_OPTIONS}
              value={props.appearance.value}
              onValueChange={(v) => props.appearance.onChange(v as AppearanceChoice)}
            />
          }
        />
        {props.textSize && props.textSize.sizes.length > 1 ? (
          <TextSizeRow {...props.textSize} />
        ) : null}
        {props.anyApp ? <AnyAppRow {...props.anyApp} /> : null}
      </div>
      <h2 className="sq-agents-h2">Library</h2>
      <div className="sq-agents-panel">
        <SettingsRow
          title="Location"
          detail={
            <>
              {props.location ? <PathText path={props.location} /> : null}
              {onOpenAnother ? <span className="sq-settings-row-more">{MOVE_LINE}</span> : null}
            </>
          }
          end={
            onShowLocation || onOpenAnother ? (
              <span className="sq-settings-actions">
                {onShowLocation ? (
                  <OnceButton action={{ label: "Show in Finder", onPress: onShowLocation }} />
                ) : null}
                {onOpenAnother ? (
                  <OnceButton action={{ label: "Open Another Library…", onPress: onOpenAnother }} />
                ) : null}
              </span>
            ) : null
          }
        />
        <SettingsRow
          title="Size"
          detail={props.contents}
          end={<span className="sq-settings-value">{props.size}</span>}
        />
        {props.earlier?.map((view) => (
          <EarlierLibraryRow key={view.id} view={view} />
        ))}
      </div>
      <h2 className="sq-agents-h2">Backups and history</h2>
      <div className="sq-agents-panel">
        <SettingsRow title="Backups" detail={props.backupLine} />
        <SettingsRow title="Items in the Trash" detail={props.trashLine} />
        <SettingsRow title="Agent activity" detail={props.activityLine} />
      </div>
      {props.updates ? <UpdatesGroup view={props.updates} /> : null}
    </section>
  );
}
