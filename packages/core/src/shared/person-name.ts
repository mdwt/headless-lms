export function displayName(
  person: { firstName?: string | null; lastName?: string | null },
  fallback = '',
): string {
  const name = [person.firstName, person.lastName].filter(Boolean).join(' ');
  return name || fallback;
}
