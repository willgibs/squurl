// A file of a board on its way out, a PDF or a movie: made ahead for the panel, saved where the person
// says, stopped. It belongs to the open board and not to the panel, which can be closed while a long one is saved.
import type { BoardEngine } from "@squurl/canvas";
import { useEffect, useMemo, useRef, useState } from "react";
import type { BoardFileOut } from "../host.ts";
import { useEvent } from "../shell/hooks.ts";
import { errorText } from "../shell/messages.ts";
import type { Toast } from "../shell/useUndoLog.ts";
import { standStill } from "./openWords.ts";

export interface FileWork<Wanted> {
  /** The one that is made, and how large it is. */
  made: { key: string; bytes: number } | null;
  /** One is being made: how far it is, once that is known. */
  making: { done: number; of: number } | "begun" | null;
  /** The person has asked for it to be saved. */
  saving: boolean;
  /** Makes it now, for whatever comes next. */
  ready(wanted: Wanted): void;
  /** Saves it where the person says; true once it is there. */
  save(wanted: Wanted): Promise<boolean>;
  stop(): void;
  /** Nothing is going to be done with it: the panel has closed, or shows a picture. */
  letGo(): void;
}

interface Making {
  key: string;
  made: Promise<void>;
  stopped: boolean;
  /** So many items in it could not be played. */
  stands: number;
}

/** Which file it is: another one after any change or choice. */
export const keyOf = (wanted: object): string => JSON.stringify(wanted);

/** `what` it is called in a sentence. */
export function useBoardFile<Wanted extends object>(
  out: BoardFileOut<Wanted> | undefined,
  engine: BoardEngine,
  toast: Toast,
  what: "PDF" | "movie",
): FileWork<Wanted> | null {
  const [made, setMade] = useState<FileWork<Wanted>["made"]>(null);
  const [making, setMaking] = useState<FileWork<Wanted>["making"]>(null);
  const [saving, setSaving] = useState(false);
  /** The one that is being made or was made last, and whether it was stopped. */
  const last = useRef<Making | null>(null);

  useEffect(
    () => out?.onDrawn((drawn) => setMaking((now) => (now && drawn.of > 0 ? drawn : now))),
    [out],
  );

  const make = useEvent((wanted: Wanted) => {
    const key = keyOf(wanted);
    if (last.current?.key === key) return last.current;
    const is = () => last.current === it;
    setMade(null);
    setMaking("begun");
    const work = async (it: Making) => {
      try {
        // The core draws what it has: what was just moved has to be there first.
        await engine.settled();
        const file = await out?.ready(wanted);
        it.stands = file?.stands ?? 0;
        if (is() && file) setMade({ key, bytes: file.bytes });
      } catch {
        // The next to ask tries again; whoever saves it hears why.
        if (is()) last.current = null;
      } finally {
        if (is() || last.current === null) setMaking(null);
      }
    };
    const it: Making = { key, made: Promise.resolve(), stopped: false, stands: 0 };
    it.made = work(it);
    last.current = it;
    return it;
  });

  const ready = useEvent((wanted: Wanted) => {
    if (!saving) make(wanted);
  });
  const save = useEvent(async (wanted: Wanted) => {
    if (!out || saving) return false;
    setSaving(true);
    const it = make(wanted);
    try {
      await engine.settled();
      if (!(await out.save(wanted))) return false;
      await it.made;
      toast(it.stands > 0 ? `Saved the ${what}. ${standStill(it.stands)}` : `Saved the ${what}`);
      return true;
    } catch (e) {
      if (!it.stopped) toast(`Could not save the ${what}: ${errorText(e)}`);
      return false;
    } finally {
      setSaving(false);
    }
  });
  const stop = useEvent(() => {
    if (last.current) last.current.stopped = true;
    last.current = null;
    setMaking(null);
    void out?.stop().catch(() => {});
  });
  const letGo = useEvent(() => {
    if (saving) return;
    last.current = null;
    setMade(null);
    setMaking(null);
    void out?.ready(null).catch(() => {});
  });
  return useMemo(
    () => (out ? { made, making, saving, ready, save, stop, letGo } : null),
    [out, made, making, saving, ready, save, stop, letGo],
  );
}
