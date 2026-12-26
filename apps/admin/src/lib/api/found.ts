import { notFound } from "next/navigation";

import { ApiError } from "./http";

export function isUnknownId(err: unknown): boolean {
  return err instanceof ApiError && (err.status === 404 || err.status === 400);
}

export async function foundById<T>(read: Promise<T>): Promise<T> {
  try {
    return await read;
  } catch (err) {
    if (isUnknownId(err)) notFound();
    throw err;
  }
}
