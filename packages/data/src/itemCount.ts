import type { ItemsQueryResult } from "@squurl/api/types";
import { ItemQuery } from "./query.ts";

/**
 * A search's total alone, kept as the core has it: read, refreshed and compared as the grid's rows
 * are, so a count shown beside a search changes when that search's rows would.
 */
export class ItemCount extends ItemQuery {
  protected override async fetchPage(): Promise<ItemsQueryResult> {
    const { filter } = this.query;
    const { total } = await this.client.call("items.query", { filter, limit: 1 });
    return { rows: [], total, cursor: null };
  }
}
