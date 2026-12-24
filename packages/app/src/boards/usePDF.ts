// A board's PDF on its way out: made ahead for the panel, saved where the person says, stopped. It
// belongs to the open board and not to the panel, which can be closed while a long one is saved.
import type { BoardEngine } from "@squurl/canvas";
import { useEffect, useMemo, useRef, useState } from "react";
import type { BoardPDFOut, BoardPDFWanted } from "../host.ts";
import { useEvent } from "../shell/hooks.ts";
import { errorText } from "../shell/messages.ts";
import type { Toast } from "../shell/useUndoLog.ts";

export interface PDFWork {
  /** The one that is made, and how large it is. */
  made: { key: string; bytes: number } | null;
  /** One is being made: which page of how many, once that is known. */
  making: { done: number; of: number } | "begun" | null;
  /** The person has asked for it to be saved. */
  saving: boolean;
  /** Makes it now, for whatever comes next. */
  ready(wanted: BoardPDFWanted): void;
  /** Saves it where the person says; true once it is there. */
  save(wanted: BoardPDFWanted): Promise<boolean>;
  stop(): void;
  /** Nothing is going to be done with it: the panel has closed, or shows a picture. */
  letGo(): void;
}

/** Which PDF it is: another one after any change or choice. */
export const keyOf = (wanted: BoardPDFWanted): string => JSON.stringify(wanted);

export function usePDF(
  out: BoardPDFOut | undefined,
  engine: BoardEngine,
  toast: Toast,
): PDFWork | null {
  const [made, setMade] = useState<PDFWork["made"]>(null);
  const [making, setMaking] = useState<PDFWork["making"]>(null);
  const [saving, setSaving] = useState(false);
  /** The one that is being made or was made last, and whether it was stopped. */
  const last = useRef<{ key: string; made: Promise<void>; stopped: boolean } | null>(null);

  useEffect(
    () => out?.onDrawn((drawn) => setMaking((now) => (now && drawn.of > 0 ? drawn : now))),
    [out],
  );

  const make = useEvent((wanted: BoardPDFWanted) => {
    const key = keyOf(wanted);
    if (last.current?.key === key) return last.current;
    const is = () => last.current === it;
    setMade(null);
    setMaking("begun");
    const work = async () => {
      try {
        // The core draws what it has: what was just moved has to be there first.
        await engine.settled();
        const pdf = await out?.ready(wanted);
        if (is() && pdf) setMade({ key, bytes: pdf.bytes });
      } catch {
        // The next to ask tries again; whoever saves it hears why.
        if (is()) last.current = null;
      } finally {
        if (is() || last.current === null) setMaking(null);
      }
    };
    const it = { key, made: work(), stopped: false };
    last.current = it;
    return it;
  });

  const ready = useEvent((wanted: BoardPDFWanted) => {
    if (!saving) make(wanted);
  });
  const save = useEvent(async (wanted: BoardPDFWanted) => {
    if (!out || saving) return false;
    setSaving(true);
    const it = make(wanted);
    try {
      await engine.settled();
      if (!(await out.save(wanted))) return false;
      toast("Saved the PDF");
      return true;
    } catch (e) {
      if (!it.stopped) toast(`Could not save the PDF: ${errorText(e)}`);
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
