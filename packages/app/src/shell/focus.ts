// What the window's parts ask of the focus. The rule that it is never lost is focusKept.ts.

/** No control has the focus, or only one in what is `leaving` (a selector). */
export function focusIsFree(leaving?: string): boolean {
  const a = document.activeElement;
  return !a || a === document.body || (leaving !== undefined && a.closest(leaving) !== null);
}

/**
 * A field on the stage is done with, by a key: the stage has the focus again, and with it its own
 * keys. Elsewhere the field only lets go.
 */
export function leaveField(field: HTMLElement): void {
  const stage = field.closest<HTMLElement>(".sq-morph");
  if (stage) stage.focus({ preventScroll: true });
  else field.blur();
}
