// The line at the window's foot over time: it says its last words until it has gone, is read aloud once
// for each state, and passes by itself only while someone could read it.
import { type ReactElement, useEffect, useState } from "react";
import { MoveLine, type MoveLineProps } from "./MoveLine.tsx";
import type { LineWords } from "./words.ts";

/** What passes by itself stays this long. */
export const PASS_MS = 10_000;

export interface FootLineProps extends Omit<MoveLineProps, "words" | "open" | "onHeld"> {
  /** Null once there is nothing to say. */
  words: LineWords | null;
  /** What is told of, apart from how it is drawn: each is read aloud once. */
  heard: string;
  announce(text: string): void;
  onPassed(): void;
}

export function FootLine({
  heard,
  announce,
  onPassed,
  words,
  state,
  ...line
}: FootLineProps): ReactElement | null {
  const open = words !== null;
  // What it said stays in it as it leaves.
  const [last, setLast] = useState<{ words: LineWords; state: string } | null>(null);
  if (words && (last?.state !== state || !same(last.words, words))) setLast({ words, state });
  useEffect(() => {
    if (open || !last) return;
    const timer = setTimeout(() => setLast(null), 240);
    return () => clearTimeout(timer);
  }, [open, last]);
  const said = words?.said ?? "";
  // biome-ignore lint/correctness/useExhaustiveDependencies: once for each state, not for its numbers.
  useEffect(() => {
    if (said) announce(said);
  }, [heard, announce]);

  const [held, setHeld] = useState(false);
  const passing = words?.passing === true && !held && !line.covered;
  // biome-ignore lint/correctness/useExhaustiveDependencies: each state has its own time.
  useEffect(() => {
    if (!passing) return;
    let timer = 0;
    const run = () => {
      clearTimeout(timer);
      if (document.visibilityState === "visible") timer = window.setTimeout(onPassed, PASS_MS);
    };
    run();
    document.addEventListener("visibilitychange", run);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", run);
    };
  }, [passing, state, onPassed]);

  if (!last) return null;
  return <MoveLine {...line} words={last.words} state={last.state} open={open} onHeld={setHeld} />;
}

export const same = (a: object, b: object | null): boolean =>
  JSON.stringify(a) === JSON.stringify(b);
