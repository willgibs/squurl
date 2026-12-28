import {
  ChevronDown,
  CloudOff,
  FileQuestion,
  FolderDown,
  FolderLock,
  MoreHorizontal,
  Smartphone,
} from "lucide-react";
import {
  Fragment,
  type ReactElement,
  type ReactNode,
  type Ref,
  useEffect,
  useId,
  useState,
} from "react";
import type { AgentsNotice } from "./AgentsPage.tsx";
import { Button, IconButton } from "./Button.tsx";
import { PathText } from "./GeneralPage.tsx";
import { MenuContent, MenuItem, Menu as MenuRoot, MenuTrigger } from "./Menu.tsx";
import { MenuGroup, MenuGroupLabel, MenuSeparator } from "./MenuParts.tsx";
import { Tooltip } from "./Tooltip.tsx";
import { cleanUntrustedText } from "./untrusted.ts";
import { Icon } from "./util.tsx";

/** One watched folder as the page shows it; the line is written by the host (app). */
export interface CaptureFolderView {
  id: string;
  name: string;
  /** The core's `displayPath` (with ~). */
  path: string;
  line: string;
  state: "watching" | "missing" | "denied";
  after: "leave" | "trash";
}

/**
 * The iPhone's section: iCloud Drive off; never set up (the code and its steps); set up and
 * waiting for a first save; something arrived. `code`: the code shown again (Show Code).
 */
export type CapturePhoneView =
  | { state: "off" }
  | { state: "new" }
  | { state: "wait"; code: boolean }
  | { state: "got"; id: string; title: string; detail: string; code: boolean };

export interface CapturePageProps {
  headingRef?: Ref<HTMLHeadingElement>;
  /** Until the first read answers, and when it fails, only the header shows. */
  status: "loading" | "ready" | "error";
  folders: readonly CaptureFolderView[];
  /** At the limit: "Add Folder…" is dimmed and says why (the contract's sentence). */
  limit?: string | undefined;
  phone: CapturePhoneView;
  /** "Add Folder…" and "Locate…": absent where the host has no folder panel (a browser). */
  onAdd?: (() => void) | undefined;
  onLocate?: ((id: string) => void) | undefined;
  /** "Show in Finder": absent where the host cannot show a folder. */
  onShowFolder?: ((id: string) => void) | undefined;
  onAfter: (id: string, after: "leave" | "trash") => void;
  onStop: (id: string) => void;
  /** "Done". */
  onPhoneAdded: () => void;
  onShowCode: () => void;
  notices?: readonly AgentsNotice[];
  onDismissNotice?: (id: string) => void;
}

const AFTER: readonly ["leave" | "trash", string][] = [
  ["leave", "Leave It"],
  ["trash", "Move It to the Trash"],
];

/** A double click acts once, and a held key repeats nothing. */
const once = (fn: () => void) => ({
  onClick: (e: { detail: number }) => {
    if (e.detail <= 1) fn();
  },
  onKeyDown: (e: { repeat: boolean; key: string; preventDefault: () => void }) => {
    if (e.repeat && (e.key === "Enter" || e.key === " ")) e.preventDefault();
  },
});

/**
 * Settings → Capture (round 16, R16-1: B for the folders, A for the iPhone): the folders Squurl
 * watches, each with its own "After adding", and saving from an iPhone through iCloud Drive.
 * NOT DRAWN, confirmed from the lane's pictures: the refused folder (the missing row's form with
 * its own sentence) and the dimmed "Add Folder…" with its tip.
 */
export function CapturePage(props: CapturePageProps): ReactElement {
  const id = useId();
  return (
    <section className="sq-settings-page sq-capture" aria-labelledby={id}>
      <header className="sq-settings-page-header">
        <h1 id={id} ref={props.headingRef} tabIndex={-1} className="sq-agents-title">
          Capture
        </h1>
        <p className="sq-agents-lede">
          Squurl adds what appears in the folders you choose, and what you save on your iPhone. It
          keeps its own copy of every file.
        </p>
      </header>
      {(props.notices ?? []).map((n) => (
        <div key={n.id} className="sq-agents-panel sq-agents-banner" role="alert">
          <span className="sq-agents-grow">{n.text}</span>
          <Button variant="neutral" onClick={() => props.onDismissNotice?.(n.id)}>
            Dismiss
          </Button>
        </div>
      ))}
      {props.status !== "ready" ? null : (
        <>
          <div className="sq-agents-h2-row">
            <h2 className="sq-agents-h2">Folders Squurl watches</h2>
            {props.folders.length > 0 && props.onAdd ? (
              <AddFolder onAdd={props.onAdd} limit={props.limit} />
            ) : null}
          </div>
          {props.folders.length === 0 ? (
            <div className="sq-agents-panel sq-capture-empty">
              <Icon icon={FolderDown} size={22} />
              <h3 className="sq-capture-empty-title">No folders yet</h3>
              <p className="sq-settings-row-detail">
                Choose a folder, and every picture, video and web link that appears in it is added
                to your library.
              </p>
              {props.onAdd ? <AddFolder onAdd={props.onAdd} limit={props.limit} /> : null}
            </div>
          ) : (
            <ul className="sq-agents-panel sq-agents-list">
              {props.folders.map((f) => (
                <FolderRow key={f.id} folder={f} {...props} />
              ))}
            </ul>
          )}
          <h2 className="sq-agents-h2">From your iPhone</h2>
          <PhoneSection {...props} />
        </>
      )}
    </section>
  );
}

function AddFolder({ onAdd, limit }: { onAdd: () => void; limit: string | undefined }) {
  const tip = useId();
  if (!limit) {
    return (
      <Button size="sm" {...once(onAdd)}>
        Add Folder…
      </Button>
    );
  }
  // At the limit it stays focusable, so the tip is found by hover, by focus and by VoiceOver.
  return (
    <>
      <Tooltip content={limit}>
        <Button size="sm" aria-disabled="true" aria-describedby={tip}>
          Add Folder…
        </Button>
      </Tooltip>
      <span id={tip} className="sq-visually-hidden">
        {limit}
      </span>
    </>
  );
}

/**
 * A folder's name is text from outside: cleaned, at the contract's own 255; a name that nothing is
 * left of reads "Unnamed folder".
 */
export function folderName(name: string): string {
  return cleanUntrustedText(name, 255) || "Unnamed folder";
}

function FolderRow({
  folder,
  onLocate,
  onShowFolder,
  onAfter,
  onStop,
}: { folder: CaptureFolderView } & CapturePageProps): ReactElement {
  const id = useId();
  const off = folder.state !== "watching";
  const name = folderName(folder.name);
  return (
    <li className="sq-settings-row sq-capture-row" data-state={folder.state}>
      <span className="sq-capture-tile" aria-hidden="true">
        <Icon
          icon={folder.state === "denied" ? FolderLock : off ? FileQuestion : FolderDown}
          size={18}
        />
      </span>
      <div className="sq-settings-row-text sq-capture-text">
        <bdi id={`${id}-name`} className="sq-settings-row-title sq-capture-name" title={name}>
          {name}
        </bdi>
        <PathText path={folder.path} />
        <span className="sq-settings-row-detail">{folder.line}</span>
        {off ? null : (
          <div className="sq-capture-after">
            <span id={`${id}-after`} className="sq-capture-after-label">
              After adding
            </span>
            <MenuRoot>
              <MenuTrigger
                render={
                  <Button
                    size="sm"
                    className="sq-capture-popup"
                    id={`${id}-value`}
                    aria-labelledby={`${id}-after ${id}-value ${id}-name`}
                  >
                    {AFTER.find(([v]) => v === folder.after)?.[1]}
                    <Icon icon={ChevronDown} size={12} />
                  </Button>
                }
              />
              <MenuContent align="start">
                <MenuGroup>
                  <MenuGroupLabel>After adding a file</MenuGroupLabel>
                  {AFTER.map(([value, label]) => (
                    <MenuItem
                      key={value}
                      checked={folder.after === value}
                      onClick={() => {
                        if (folder.after !== value) onAfter(folder.id, value);
                      }}
                    >
                      {label}
                    </MenuItem>
                  ))}
                </MenuGroup>
              </MenuContent>
            </MenuRoot>
          </div>
        )}
      </div>
      {folder.state === "missing" && onLocate ? (
        <Button
          size="sm"
          variant="outline"
          aria-describedby={`${id}-name`}
          {...once(() => onLocate(folder.id))}
        >
          Locate…
        </Button>
      ) : null}
      <RowMenu
        name={name}
        items={[
          ...(onShowFolder ? [["Show in Finder", () => onShowFolder(folder.id)] as const] : []),
          ["Stop Watching", () => onStop(folder.id)] as const,
        ]}
      />
    </li>
  );
}

/** The row's "…" menu; a separator before its last item when there is more than one. */
function RowMenu({
  name,
  items,
}: {
  name: string;
  items: readonly (readonly [string, () => void])[];
}): ReactElement {
  return (
    <MenuRoot>
      <MenuTrigger
        render={
          <IconButton label={`More for ${name}`} size={28} tone="muted">
            <Icon icon={MoreHorizontal} size={14} />
          </IconButton>
        }
      />
      <MenuContent align="end">
        {items.map(([label, run], i) => (
          <Fragment key={label}>
            {i > 0 && label === "Stop Watching" ? <MenuSeparator /> : null}
            <MenuItem onClick={run}>{label}</MenuItem>
          </Fragment>
        ))}
      </MenuContent>
    </MenuRoot>
  );
}

function PhoneSection({
  phone,
  onPhoneAdded,
  onShowCode,
  onShowFolder,
}: CapturePageProps): ReactElement {
  if (phone.state === "off") {
    return (
      <div className="sq-agents-panel">
        <PhoneRow
          icon={<Icon icon={CloudOff} size={18} />}
          title="iCloud Drive is off on this Mac"
          detail="Saving from your iPhone goes through iCloud Drive. Turn it on in System Settings, then come back here."
        />
      </div>
    );
  }
  if (phone.state === "new" || phone.code) {
    return (
      <div className="sq-agents-panel sq-capture-code">
        <IphoneCode />
        <div className="sq-capture-steps">
          <ol>
            <li>Scan this with your iPhone’s camera and add the shortcut.</li>
            <li>In any app, tap Share, then Save to Squurl.</li>
            <li>What you save arrives in the library here.</li>
          </ol>
          <p className="sq-settings-row-detail">
            It travels through your iCloud Drive, in a folder named Squurl. This Mac removes each
            item from that folder once it is added.
          </p>
          <Button size="sm" {...once(onPhoneAdded)}>
            Done
          </Button>
        </div>
      </div>
    );
  }
  if (phone.state === "wait") {
    return (
      <div className="sq-agents-panel">
        <PhoneRow
          icon={<Icon icon={Smartphone} size={18} />}
          title="Waiting for the first item"
          detail="Share something on your iPhone and choose Save to Squurl. It can take a minute to come through iCloud Drive."
          right={
            <Button size="sm" variant="outline" {...once(onShowCode)}>
              Show Code
            </Button>
          }
        />
      </div>
    );
  }
  return (
    <div className="sq-agents-panel">
      <PhoneRow
        icon={<Icon icon={Smartphone} size={18} />}
        title={phone.title}
        detail={phone.detail}
        right={
          <RowMenu
            name="iPhone"
            items={[
              ["Show Code", onShowCode] as const,
              ...(onShowFolder ? [["Show in Finder", () => onShowFolder(phone.id)] as const] : []),
            ]}
          />
        }
      />
    </div>
  );
}

function PhoneRow({
  icon,
  title,
  detail,
  right,
}: {
  icon: ReactNode;
  title: string;
  detail: string;
  right?: ReactNode;
}): ReactElement {
  return (
    <div className="sq-settings-row sq-capture-row">
      <span className="sq-capture-tile" aria-hidden="true">
        {icon}
      </span>
      <div className="sq-settings-row-text">
        <span className="sq-settings-row-title">{title}</span>
        <span className="sq-settings-row-detail">{detail}</span>
      </div>
      {right}
    </div>
  );
}

/** The modules, loaded with the page (never at start): 4 px each, a 4-module quiet zone. */
let rows: readonly string[] | null = null;
const loadRows = () =>
  import("./iphoneCode.ts").then((m) => {
    rows = m.IPHONE_CODE_ROWS;
    return rows;
  });

/** One path for every run of dark modules, row by row, in module units. */
export function codePath(modules: readonly string[]): string {
  let d = "";
  modules.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (row[x] !== "1") continue;
      let run = 1;
      while (row[x + run] === "1") run++;
      d += `M${x + 4} ${y + 4}h${run}v1h-${run}z`;
      x += run - 1;
    }
  });
  return d;
}

function IphoneCode(): ReactElement {
  const [modules, setModules] = useState(rows);
  useEffect(() => {
    if (modules) return;
    let live = true;
    void loadRows().then((r) => {
      if (live) setModules(r);
    });
    return () => {
      live = false;
    };
  }, [modules]);
  const n = (modules?.length ?? 25) + 8;
  return (
    <svg
      className="sq-capture-qr"
      width={n * 4}
      height={n * 4}
      viewBox={`0 0 ${n} ${n}`}
      role="img"
      aria-label="QR code"
      shapeRendering="crispEdges"
    >
      <rect width={n} height={n} fill="#ffffff" />
      {modules ? <path fill="#161616" d={codePath(modules)} /> : null}
      {modules ? null : <g data-settling="" />}
    </svg>
  );
}
