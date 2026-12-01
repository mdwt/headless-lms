import type { OrganizationService, OrgUserProfile } from '../../organizations/index.js';

export async function peopleById(
  people: Pick<OrganizationService, 'getOrgUserProfilesByIds'>,
  orgId: string,
  ids: string[],
): Promise<Map<string, OrgUserProfile>> {
  if (ids.length === 0) {
    return new Map();
  }
  const found = await people.getOrgUserProfilesByIds(orgId, ids);
  return new Map(found.map((person) => [person.id, person]));
}

export function shownName(person: OrgUserProfile | undefined): string | null {
  const named = person?.displayName?.trim();
  if (named) {
    return named;
  }
  const composed = [person?.firstName, person?.lastName]
    .filter((part) => part !== null && part !== undefined)
    .join(' ')
    .trim();
  return composed || null;
}

export function orgImageAssetId(orgId: string, person: OrgUserProfile | undefined): string | null {
  return person?.imageAssetOrgId === orgId ? person.imageAssetId : null;
}
