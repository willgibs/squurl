// "Keep as Picture": all that stands in the window as one large picture, to be saved, copied, shared
// or dragged out. It is drawn as the panel opens; what the panel shows is the picture itself.
import {
  Button,
  Icon,
  IconButton,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Tooltip,
} from "@squurl/ui";
import { Share } from "lucide-react";
import {
  type ReactElement,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import type { KeptPictureOut } from "../host.ts";
import { errorText } from "../shell/messages.ts";
import type { Toast } from "../shell/useUndoLog.ts";
import { KEEP_AS_PICTURE } from "../shell/views.ts";

/** What stands in the window can be drawn as a picture. */
export interface WallHandle {
  keep(
    tell: (done: number, of: number) => void,
    signal: AbortSignal,
  ): Promise<{ picture: Blob; width: number; height: number }>;
  /** What has the keys there. */
  keysAt(): HTMLElement | null;
  /** Tells when something else stands there: one was hidden or saved, or the search goes on. */
  changes(tell: () => void): () => void;
}

/** In a browser it can be saved, as anything is that one takes from a page. */
export const downloads: KeptPictureOut = (() => {
  let given: Blob | null = null;
  return {
    give: async (picture) => {
      given = picture;
    },
    save: async () => {
      if (!given) return false;
      const link = document.createElement("a");
      const now = new Date();
      const month = now.toLocaleDateString("en-US", { month: "long" });
      link.download = `Everything, ${now.getDate()} ${month} ${now.getFullYear()}.jpg`;
      link.href = URL.createObjectURL(given);
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
      return true;
    },
  };
})();

const KEEP = KEEP_AS_PICTURE;
/** The panel stands under its button, or under all of them where that one has stepped aside. */
const anchor = () =>
  document.querySelector(".sq-wall-keep-button") ?? document.querySelector(".sq-toolbar-actions");
const COPIED_MS = 2000;
const AGAIN_MS = 200;
const DRAG_PX = 4;
const number = (n: number) => n.toLocaleString("en-US");

export function KeepAsPicture(p: {
  wall: RefObject<WallHandle | null>;
  out: KeptPictureOut;
  toast: Toast;
  open: boolean;
  onOpen(open: boolean): void;
  /** The toolbar has no room for its button; the menus and the palette open it as well. */
  aside: boolean;
}): ReactElement {
  return (
    <Popover open={p.open} onOpenChange={p.onOpen}>
      {p.aside ? null : (
        <Tooltip content={KEEP}>
          <PopoverTrigger
            render={
              <IconButton className="sq-shell-wall-button sq-wall-keep-button" label={KEEP}>
                <Icon icon={Share} />
              </IconButton>
            }
          />
        </Tooltip>
      )}
      <PopoverContent
        align="end"
        anchor={anchor}
        className="sq-wall-keep"
        aria-label={KEEP}
        // Not back to the button, whose hint would take the next Escape: what stands there goes on.
        finalFocus={() => p.wall.current?.keysAt() ?? true}
      >
        <Panel wall={p.wall} out={p.out} toast={p.toast} onClose={() => p.onOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}

interface Made {
  /** An address of the page's own, for as long as the panel is open. */
  src: string;
  width: number;
  height: number;
}

function Panel(p: {
  wall: RefObject<WallHandle | null>;
  out: KeptPictureOut;
  toast: Toast;
  onClose(): void;
}): ReactElement {
  const { wall, out, toast } = p;
  const [drawn, setDrawn] = useState({ done: 0, of: 0 });
  const [made, setMade] = useState<Made | null>(null);
  const [failed, setFailed] = useState(false);
  // What is hidden while the picture is made, or lies here, must not be in it: it is made anew.
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = wall.current?.changes(() => {
      setMade(null);
      setFailed(false);
      clearTimeout(timer);
      timer = setTimeout(() => setTurn((n) => n + 1), AGAIN_MS);
    });
    return () => {
      clearTimeout(timer);
      off?.();
    };
  }, [wall]);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: made again when something else stands there.
  useEffect(() => {
    const gone = new AbortController();
    let src = "";
    const make = async () => {
      const kept = await wall.current?.keep(
        (done, of) => gone.signal.aborted || setDrawn({ done, of }),
        gone.signal,
      );
      if (!kept) throw new Error("nothing stands here");
      gone.signal.throwIfAborted();
      await out.give(kept.picture);
      gone.signal.throwIfAborted();
      src = URL.createObjectURL(kept.picture);
      setMade({ src, width: kept.width, height: kept.height });
    };
    make().catch(() => gone.signal.aborted || setFailed(true));
    return () => {
      gone.abort();
      if (src) URL.revokeObjectURL(src);
      void out.give(null).catch(() => {});
    };
  }, [wall, out, turn]);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  const run = async (what: string, act: () => Promise<unknown>) => {
    if (busy || !made) return;
    setBusy(true);
    try {
      await act();
    } catch (e) {
      toast(`Could not ${what} the picture: ${errorText(e)}`);
    } finally {
      setBusy(false);
    }
  };
  const save = () =>
    run("save", async () => {
      if (!(await out.save())) return;
      toast("Saved the picture");
      p.onClose();
    });
  const { copy, share, dragOut } = out;

  const press = useRef<{ x: number; y: number } | null>(null);
  const onMove = (e: ReactPointerEvent<HTMLElement>) => {
    const from = press.current;
    if (!from || Math.hypot(e.clientX - from.x, e.clientY - from.y) < DRAG_PX) return;
    press.current = null;
    const r = e.currentTarget.getBoundingClientRect();
    const grab = { x: (from.x - r.left) / r.width, y: (from.y - r.top) / r.height };
    void run("drag out", async () => dragOut?.(grab));
  };
  const letGo = () => {
    press.current = null;
  };
  const off = busy || !made;
  return (
    <>
      <div className="sq-wall-keep-place">
        {made ? (
          <img
            src={made.src}
            alt="Everything, by color"
            draggable={false}
            data-drag={dragOut ? "" : undefined}
            onPointerDown={(e) => {
              if (e.button !== 0 || !dragOut) return;
              e.preventDefault();
              e.currentTarget.setPointerCapture(e.pointerId);
              press.current = { x: e.clientX, y: e.clientY };
            }}
            onPointerMove={onMove}
            onPointerUp={letGo}
            onPointerCancel={letGo}
          />
        ) : failed ? null : (
          <span
            className="sq-wall-keep-bar"
            style={{ scale: `${drawn.of > 0 ? drawn.done / drawn.of : 0} 1` }}
          />
        )}
      </div>
      <div className="sq-wall-keep-end">
        <p aria-live="polite">
          {failed
            ? "The picture could not be drawn."
            : made
              ? `JPEG, ${number(made.width)} × ${number(made.height)}`
              : "Making the picture…"}
        </p>
        {share ? (
          <Button
            aria-disabled={off}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              void run("share", () => share({ x: r.left + r.width / 2, y: r.bottom }));
            }}
          >
            Share…
          </Button>
        ) : null}
        {copy ? (
          <Button
            aria-disabled={off}
            onClick={() => run("copy", () => copy().then(() => setCopied(true)))}
          >
            {copied ? "Copied" : "Copy"}
          </Button>
        ) : null}
        <Button variant="ink" aria-disabled={off} onClick={save}>
          Save…
        </Button>
      </div>
    </>
  );
}
