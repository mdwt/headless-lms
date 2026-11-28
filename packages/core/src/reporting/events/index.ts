import type { FileUrls } from '../../assets/index.js';
import { UNNAMED_MEMBER } from '../../identity/index.js';
import type { OrganizationService, OrgUserProfile } from '../../organizations/index.js';
import type { EventAttendee, EventAttendeeFace, EventAttendeeSource } from '../../types/index.js';

export interface EventAttendeeRow {
  orgUserId: string;
  source: EventAttendeeSource;
  grantedAt: Date;
}

export type EventFaceRow = Pick<EventAttendeeRow, 'orgUserId'>;

export interface EventFaces {
  total: number;
  rows: EventFaceRow[];
}

export interface EventReader {
  orgUserId: string;
  readAll: boolean;
  readIds: string[];
}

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

export function attendeeFace(
  orgId: string,
  row: EventFaceRow,
  person: OrgUserProfile | undefined,
  fileUrls: Pick<FileUrls, 'publicImage'>,
): EventAttendeeFace {
  const imageAssetId = orgImageAssetId(orgId, person);
  return {
    orgUserId: row.orgUserId,
    name: shownName(person) ?? UNNAMED_MEMBER,
    avatarUrl: imageAssetId ? fileUrls.publicImage(orgId, row.orgUserId, imageAssetId) : null,
  };
}

export function attendeeView(
  orgId: string,
  row: EventAttendeeRow,
  person: OrgUserProfile | undefined,
  fileUrls: Pick<FileUrls, 'publicImage'>,
): EventAttendee {
  return {
    ...attendeeFace(orgId, row, person, fileUrls),
    source: row.source,
    grantedAt: row.grantedAt,
  };
}
