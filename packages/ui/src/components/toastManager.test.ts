import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createToastManager, type ToastOptions } from "./Toast.tsx";

/** What draws the toasts, as `ToastStack` hands it over. */
function drawn() {
  const shown: ToastOptions[] = [];
  const closed: (string | undefined)[] = [];
  return {
    shown,
    closed,
    add(toast: ToastOptions) {
      shown.push(toast);
      return toast.id ?? "";
    },
    close: (id?: string) => void closed.push(id),
  };
}
const titles = (toasts: ToastOptions[]) => toasts.map((t) => t.title);

describe("toasts raised before what draws them is here", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("are kept, and handed over in order once the region that says them is known", () => {
    const toasts = createToastManager();
    const first = toasts.add({ title: "Copied" });
    toasts.add({ title: "Moved to Trash" });
    expect(toasts.waiting()?.title).toBe("Moved to Trash");
    const to = drawn();
    toasts.connect(to);
    // One raised in between keeps its turn.
    toasts.add({ title: "Added" });
    expect(to.shown).toEqual([]);
    vi.runAllTimers();
    expect(titles(to.shown)).toEqual(["Copied", "Moved to Trash", "Added"]);
    expect(to.shown[0]?.id).toBe(first);
    expect(toasts.waiting()).toBeNull();
    // From then on each goes straight there.
    toasts.add({ title: "Renamed" });
    expect(titles(to.shown)).toEqual(["Copied", "Moved to Trash", "Added", "Renamed"]);
    toasts.close(first);
    expect(to.closed).toEqual([first]);
  });

  it("can be closed and changed while they wait", () => {
    const toasts = createToastManager();
    const onClose = vi.fn();
    const id = toasts.add({ title: "Moved to Trash", onClose });
    toasts.add({ id: "undo", title: "Undoing" });
    toasts.add({ id: "undo", title: "Undone" });
    toasts.close(id);
    expect(onClose).toHaveBeenCalledTimes(1);
    const to = drawn();
    toasts.connect(to);
    vi.runAllTimers();
    expect(titles(to.shown)).toEqual(["Undone"]);
  });

  it("wait again when what draws them leaves", () => {
    const toasts = createToastManager();
    const leave = toasts.connect(drawn());
    vi.runAllTimers();
    leave();
    toasts.add({ title: "Added" });
    expect(toasts.waiting()?.title).toBe("Added");
    const to = drawn();
    toasts.connect(to);
    vi.runAllTimers();
    expect(titles(to.shown)).toEqual(["Added"]);
  });
});
