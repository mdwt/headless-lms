import { AsyncLocalStorage } from "node:async_hooks";
import type { Tx } from "./client.js";

export interface OpenTransaction {
  db: object;
  tx: Tx;
  open: boolean;
  failure?: { error: unknown };
}

export const transactions = new AsyncLocalStorage<OpenTransaction>();

export function openTransaction(db: object): Tx | undefined {
  const current = transactions.getStore();
  return current?.open && current.db === db ? current.tx : undefined;
}
