const TOKEN = /<@([A-Za-z0-9_-]+)>/g;
export const UNNAMED = 'A member';

export function mentionTokens(...texts: string[]): string[] {
  const found = new Set<string>();
  for (const text of texts) {
    for (const match of text.matchAll(TOKEN)) {
      found.add(match[1]!);
    }
  }
  return [...found];
}

export async function nameMentions(
  text: string,
  nameOf: (orgUserId: string) => Promise<string>,
): Promise<string> {
  const names = new Map<string, string>();
  for (const orgUserId of mentionTokens(text)) {
    names.set(orgUserId, await nameOf(orgUserId));
  }
  return text.replace(TOKEN, (_token, orgUserId: string) => names.get(orgUserId) ?? UNNAMED);
}

export function keepAllowed(tokens: string[], allowed: string[]): string[] {
  const kept = new Set(allowed);
  return tokens.filter((token) => kept.has(token));
}
