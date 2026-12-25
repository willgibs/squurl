// The palette's commands. A command is something the app can already do, named so the person
// can find it; the palette only lists and runs it. Any part of the app adds its own commands
// while it is mounted with `usePaletteCommands` (or `paletteCommands.register` outside React),
// so a new feature brings its commands with it and never edits this file or the palette.
import type { LucideIcon } from "lucide-react";
import { useEffect, useRef } from "react";

export interface PaletteCommand {
  /** Unique and stable, e.g. "mode.library". A later registration with the same id wins. */
  id: string;
  /** What it does, as a short imperative: "Go to Inbox". */
  label: string;
  /** Other words it should be found by. */
  keywords?: readonly string[];
  /** Key caps for its own shortcut, when it has one: ["⌘", "1"]. */
  shortcut?: readonly string[];
  icon?: LucideIcon;
  /** Listed only while this says so (read each time the palette lists commands). */
  available?: () => boolean;
  /** A command that turns something on and off: whether it is on (read as `available` is). */
  checked?: () => boolean;
  /**
   * Runs after the palette has closed and given focus back, so a command may move focus.
   */
  run: () => void;
  /** Sort position among commands; lower first. Default 100. */
  order?: number;
}

type Listener = () => void;

class CommandRegistry {
  private readonly entries = new Map<string, { command: PaletteCommand; token: object }>();
  private readonly listeners = new Set<Listener>();
  private version = 0;

  /** Adds a command; the returned function removes it (only if it is still this one). */
  register(command: PaletteCommand): () => void {
    const token = {};
    this.entries.set(command.id, { command, token });
    this.changed();
    return () => {
      if (this.entries.get(command.id)?.token !== token) return;
      this.entries.delete(command.id);
      this.changed();
    };
  }

  /** The commands available now, in order. */
  list(): PaletteCommand[] {
    return [...this.entries.values()]
      .map((e) => e.command)
      .filter((c) => c.available?.() ?? true)
      .sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
  }

  /**
   * Runs the command of this id if it is registered and available now (a menu bar item chose
   * it); else nothing. True when it ran. That there is no such command is said in the log.
   */
  run(id: string): boolean {
    const command = this.entries.get(id)?.command;
    if (!command) console.error(`Nothing was done: there is no command ${id} here.`);
    if (!command || !this.available(id)) return false;
    command.run();
    return true;
  }

  /** Whether the command of this id is registered and available now (a menu bar item's state). */
  available(id: string): boolean {
    const command = this.entries.get(id)?.command;
    return !!command && (command.available?.() ?? true);
  }

  /** Whether the command of this id is registered, available now or not. */
  has(id: string): boolean {
    return this.entries.has(id);
  }

  subscribe = (fn: Listener): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getVersion = (): number => this.version;

  private changed(): void {
    this.version++;
    for (const l of this.listeners) l();
  }
}

/** The one registry the palette reads. */
export const paletteCommands = new CommandRegistry();

/**
 * Registers commands while the calling component is mounted. The list may be rebuilt on every
 * render: commands are registered once per set of ids and labels (a label that turns with state,
 * "Hide Sidebar" to "Show Sidebar", registers again), and always run the latest closures.
 */
export function usePaletteCommands(commands: readonly PaletteCommand[]): void {
  const latest = useRef(commands);
  latest.current = commands;
  const ids = commands.map((c) => `${c.id}\t${c.label}`).join("\n");
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed by the ids and labels; closures read through `latest`.
  useEffect(() => {
    const offs = latest.current.map((c) =>
      paletteCommands.register({
        ...c,
        available: () => {
          const now = latest.current.find((x) => x.id === c.id);
          return now?.available?.() ?? true;
        },
        ...(c.checked
          ? { checked: () => latest.current.find((x) => x.id === c.id)?.checked?.() ?? false }
          : {}),
        run: () => latest.current.find((x) => x.id === c.id)?.run(),
      }),
    );
    return () => {
      for (const off of offs) off();
    };
  }, [ids]);
}
