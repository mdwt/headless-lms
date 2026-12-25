import { describe, expect, it } from 'vitest';
import { contentEvents } from './events.js';

const AT = '2026-01-01T00:00:00.000Z';

function storedSpaceEvent(link: Record<string, unknown>) {
  return {
    type: 'content.community.space.updated',
    version: 1,
    id: 'evt_1',
    orgId: 'org1',
    occurredAt: AT,
    data: {
      orgId: 'org1',
      id: 'spc_1',
      communityId: 'cmy_1',
      name: 'General',
      description: '',
      seq: 0,
      accessRule: 'all_members',
      capacity: null,
      settings: { comments: true, reactions: true, requireReview: false },
      coverAssetId: null,
      backgroundAssetId: null,
      iconAssetId: null,
      createdAt: AT,
      updatedAt: AT,
      topics: [],
      links: [
        {
          orgId: 'org1',
          id: 'slk_1',
          spaceId: 'spc_1',
          contentId: 'crs_1',
          seq: 0,
          createdAt: AT,
          updatedAt: AT,
          ...link,
        },
      ],
    },
  };
}

describe('space events', () => {
  it('read a stored event whose links predate link types and titles', () => {
    expect(contentEvents.spaceUpdated.is(storedSpaceEvent({}))).toBe(true);
  });

  it('read an event whose links carry their type and title', () => {
    const event = contentEvents.spaceUpdated.parse(
      storedSpaceEvent({ type: 'course', title: 'Wheel Throwing' }),
    );
    expect(event.data.links[0]).toMatchObject({ type: 'course', title: 'Wheel Throwing' });
  });
});
