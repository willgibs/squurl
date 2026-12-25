// How many pictures in the library have a description, for Settings › Agents: read when the page
// shows, and again, calmly, while an agent works through the library.
import type { CoreClient } from "@squurl/core-client";
import { Calm, systemClock } from "@squurl/data";
import { useEffect, useState } from "react";

export interface Described {
  /** Pictures with a description, whoever wrote it. */
  written: number;
  /** Pictures that can have one. */
  pictures: number;
}

export function useDescribed(client: CoreClient, active: boolean): Described | null {
  const [counts, setCounts] = useState<Described | null>(null);
  useEffect(() => {
    if (!active) return;
    let live = true;
    const total = async (filter: { description: "written" } | { picture: true }) =>
      (await client.call("items.query", { filter, limit: 1 })).total;
    const read = async () => {
      const ended = calm.begin();
      try {
        const [written, pictures] = await Promise.all([
          total({ description: "written" }),
          total({ picture: true }),
        ]);
        if (live) setCounts({ written, pictures });
      } catch {
        // The section waits for the next change, or for the page to be opened again.
      } finally {
        ended();
      }
    };
    const calm = new Calm(systemClock, () => void read());
    void read();
    const off = client.subscribe((e) => {
      if (e.event !== "changes") return;
      if (e.entities.includes("item_description") || e.entities.includes("item")) calm.ask();
    });
    return () => {
      live = false;
      calm.stop();
      off();
    };
  }, [client, active]);
  return counts;
}
