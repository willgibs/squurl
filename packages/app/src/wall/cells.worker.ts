import { type CellRow, layRow, type RowAsk } from "./cells.ts";

export interface ToCells {
  id: number;
  ask: RowAsk;
}
/** Without a row, it could not be made. */
export interface FromCells {
  id: number;
  row?: CellRow;
}

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<ToCells>) => void) | null;
  postMessage(message: FromCells, transfer: Transferable[]): void;
};

scope.onmessage = async ({ data: { id, ask } }) => {
  try {
    const row = await layRow(ask);
    scope.postMessage({ id, row }, [row.picture]);
  } catch {
    scope.postMessage({ id }, []);
  }
};
