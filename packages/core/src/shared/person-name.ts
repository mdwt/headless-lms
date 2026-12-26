export function displayName(
  person: { firstName?: string | null; lastName?: string | null },
  fallback = '',
): string {
  const name = [person.firstName, person.lastName]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(' ');
  return name || fallback;
}

const words = (name: string) => name.trim().split(/\s+/).join(' ');

export function splitName(name: string): { firstName?: string; lastName?: string } {
  const typed = name.trim();
  const gap = typed.search(/\s/);
  if (gap === -1) {
    return typed ? { firstName: typed } : {};
  }
  return { firstName: typed.slice(0, gap), lastName: typed.slice(gap).trim() };
}

export function sameName(
  one: Parameters<typeof displayName>[0],
  other: Parameters<typeof displayName>[0],
): boolean {
  return words(displayName(one)) === words(displayName(other));
}
