export const DELETED_USER = "Deleted user";

const MENTION = /<@([A-Za-z0-9_]+)>/g;

export function withMentionNames(
  body: string,
  mentions: readonly { orgUserId: string; name: string }[],
): string {
  const names = new Map(mentions.map((mention) => [mention.orgUserId, mention.name]));
  return body.replace(
    MENTION,
    (_token, orgUserId: string) => `@${names.get(orgUserId) ?? DELETED_USER}`,
  );
}
