import type { FileUrls } from '../assets/index.js';
import type { OrgUserProfile } from '../organizations/index.js';
import type { CommentAuthor } from './model.js';
import type { AuthorProfileReader } from './ports.js';
import type { TeamBadge } from './rules.js';

export async function authorsById(
  profiles: AuthorProfileReader,
  orgId: string,
  orgUserIds: string[],
): Promise<Record<string, OrgUserProfile>> {
  if (orgUserIds.length === 0) {
    return {};
  }
  const found = await profiles.getOrgUserProfilesByIds(orgId, orgUserIds);
  return Object.fromEntries(found.map((person) => [person.id, person]));
}

function imageOf(orgId: string, record: OrgUserProfile): string | null {
  return record.imageAssetOrgId === orgId ? record.imageAssetId : null;
}

export function authorName(record: OrgUserProfile): string | null {
  const fullName = [record.firstName, record.lastName].filter(Boolean).join(' ');
  return record.displayName?.trim() || fullName || null;
}

export function authorView(
  orgId: string,
  record: OrgUserProfile,
  fileUrls: FileUrls,
  badge: TeamBadge,
): CommentAuthor {
  const imageAssetId = imageOf(orgId, record);
  return {
    id: record.id,
    firstName: record.firstName,
    lastName: record.lastName,
    displayName: authorName(record),
    headline: record.headline,
    image: record.image,
    imageAssetId,
    imageUrl: imageAssetId ? fileUrls.publicImage(orgId, record.id, imageAssetId) : null,
    team: badge.team,
    roleName: badge.roleName,
  };
}
