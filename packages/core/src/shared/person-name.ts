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
