import { notFound } from "next/navigation";

import { ApiError } from "./http";

export async function found<T>(read: Promise<T>): Promise<T> {
  try {
    return await read;
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) notFound();
    throw err;
  }
}
