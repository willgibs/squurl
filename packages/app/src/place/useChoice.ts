import { useEffect, useRef, useState } from "react";
import { errorText, OPENING_TEXT } from "../shell/messages.ts";
import type { OfferedCopy } from "../shell/States.tsx";
import { type CopiesHost, copyOfChosen } from "./copyOfChosen.ts";

/** One of theirs that was chosen and is damaged, with a copy that is whole. */
export interface DamagedChoice {
  message: string;
  copy: OfferedCopy;
}

/** Opens a library. It calls `begins` once it is known which: until then a person is choosing. */
export type OpensLibrary = (begins: () => void) => Promise<unknown>;

/** Most open at once. One that is looked through first can take a quarter of a minute. */
const PATIENCE_MS = 1000;

/** Opening another library from a page that shows none: what it is refused for is said there. */
export function useChoice(
  copies: CopiesHost,
  onDamaged: (choice: DamagedChoice) => void,
): {
  /** That it takes a while, or what the last one was refused for. */
  said: string | null;
  /** Nothing else can be opened meanwhile, and the page shows that. */
  isLong: boolean;
  /** One is being opened now. */
  isOpening(): boolean;
  /** Takes away what the last one was refused for. */
  forget(): void;
  open(run: OpensLibrary): Promise<void>;
} {
  const [refused, setRefused] = useState<string | null>(null);
  const [isLong, setLong] = useState(false);
  // One thing at a time: what opens a library ends the page.
  const busy = useRef(false);
  const patience = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(patience.current), []);
  const open = async (run: OpensLibrary) => {
    if (busy.current) return;
    busy.current = true;
    setRefused(null);
    try {
      await run(() => {
        patience.current = setTimeout(() => setLong(true), PATIENCE_MS);
      });
    } catch (error) {
      const message = errorText(error);
      const copy = await copyOfChosen(copies);
      if (copy) onDamaged({ message, copy });
      else setRefused(message);
    } finally {
      clearTimeout(patience.current);
      setLong(false);
      busy.current = false;
    }
  };
  return {
    said: isLong ? OPENING_TEXT : refused,
    isLong,
    isOpening: () => busy.current,
    forget: () => setRefused(null),
    open,
  };
}
