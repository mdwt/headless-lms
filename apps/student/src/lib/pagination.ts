export function pageOf(raw: string | string[] | undefined): number {
  const page = Number(Array.isArray(raw) ? raw[0] : raw);
  return Number.isInteger(page) && page > 1 ? Math.min(page, Number.MAX_SAFE_INTEGER) : 1;
}
