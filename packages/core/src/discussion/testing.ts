import type { OrgUserProfile } from '../organizations/index.js';
import type { AuthorProfileReader, DiscussionRepository } from './ports.js';

export function discussionRepository(
  ...parts: Partial<DiscussionRepository>[]
): DiscussionRepository {
  return new Proxy({} as DiscussionRepository, {
    get(_target, key) {
      if (typeof key === 'symbol' || key === 'then') {
        return undefined;
      }
      const part = parts.find((candidate) => key in candidate);
      if (part) {
        return part[key as keyof DiscussionRepository];
      }
      return () => {
        throw new Error(`DiscussionRepository.${key} is not set up in this test`);
      };
    },
    has(_target, key) {
      return parts.some((candidate) => key in candidate);
    },
  });
}

export function profileReader(
  profilesOf: (orgId: string, ids: string[]) => Promise<Record<string, OrgUserProfile>>,
): AuthorProfileReader {
  return {
    async getOrgUserProfilesByIds(orgId, ids) {
      const found = await profilesOf(orgId, ids);
      return ids.flatMap((id) => found[id] ?? []);
    },
  };
}
