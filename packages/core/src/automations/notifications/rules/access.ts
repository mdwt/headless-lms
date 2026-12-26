import type { SubjectRef } from '../../../types/index.js';
import type { ListBase } from './recipients.js';

export function accessGranted(
  subject: SubjectRef,
  title: string,
  contentType: string,
  actorId: string | null,
): ListBase {
  return {
    type: 'access.granted',
    scope: 'org',
    actorId,
    communityId: null,
    spaceId: null,
    subject,
    parent: null,
    display: { contentTitle: title, contentType },
  };
}

export function communityWelcome(
  communityId: string,
  communityTitle: string,
  spaceNames: string[],
  actorId: string | null,
): ListBase {
  return {
    type: 'community.welcome',
    scope: 'community',
    actorId,
    communityId,
    spaceId: null,
    subject: { type: 'community', id: communityId },
    parent: null,
    display: { communityTitle, spaceNames },
  };
}
