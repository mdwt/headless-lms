import { describe, expect, it } from 'vitest';
import { EditMessage, SendMessage, StartDirectChat, StartGroupChat } from './chats.js';
import { CreateCommunity, SetSpaceTopics, UpdateCommunity } from './community.js';
import { CreatePost, SchedulePost } from './posts.js';
import { ProfileDetail, UpdateProfile } from './profile.js';
import { RequestUpload } from './assets.js';

const AT = new Date('2026-10-29T12:00:00Z');

describe('request limits', () => {
  it('edits a message under the same rules it was sent with', () => {
    expect(EditMessage.parse({ body: '  hi  ' })).toEqual({ body: 'hi' });
    expect(SendMessage.parse({ body: '  hi  ' }).body).toBe('hi');
    expect(EditMessage.parse({ body: '   ' })).toEqual({ body: '' });
    expect(SendMessage.parse({ body: '   ' }).body).toBe('');
    const long = 'x'.repeat(10_001);
    expect(EditMessage.safeParse({ body: long }).success).toBe(false);
    expect(SendMessage.safeParse({ body: long }).success).toBe(false);
  });

  it('caps attachments, group invitees and ids', () => {
    const ids = (n: number) => Array.from({ length: n }, (_, i) => `ast_${i}`);
    const direct = { orgUserId: 'ou_1', body: 'hi' };
    expect(StartDirectChat.safeParse({ ...direct, assetIds: ids(10) }).success).toBe(true);
    expect(StartDirectChat.safeParse({ ...direct, assetIds: ids(11) }).success).toBe(false);
    expect(StartDirectChat.safeParse({ ...direct, orgUserId: ' ' }).success).toBe(false);
    expect(StartGroupChat.safeParse({ orgUserIds: ids(99) }).success).toBe(true);
    expect(StartGroupChat.safeParse({ orgUserIds: ids(100) }).success).toBe(false);
  });

  it('bounds community, topic and direct-message settings input', () => {
    expect(CreateCommunity.safeParse({ title: 'x'.repeat(201) }).success).toBe(false);
    expect(SetSpaceTopics.parse({ topics: [{ name: '  Wins ' }] }).topics[0]!.name).toBe('Wins');
    expect(SetSpaceTopics.safeParse({ topics: [{ name: 'x'.repeat(61) }] }).success).toBe(false);
    expect(UpdateCommunity.safeParse({ settings: { groupSize: 101 } }).success).toBe(false);
    expect(UpdateCommunity.safeParse({ settings: { groupSize: 8 } }).success).toBe(true);
  });

  it('accepts a digest schedule in a valid IANA zone, or null, beside the direct-message settings', () => {
    const digest = { cadence: 'weekly', weekday: 4, hour: 7, timeZone: 'Europe/Madrid' };
    expect(UpdateCommunity.parse({ settings: { digest, groupSize: 8 } })).toEqual({
      settings: { digest, groupSize: 8 },
    });
    expect(UpdateCommunity.parse({ settings: { digest: null } })).toEqual({
      settings: { digest: null },
    });
    expect(
      UpdateCommunity.parse({ settings: { digest: { ...digest, cadence: 'daily' } } }),
    ).toEqual({ settings: { digest: { ...digest, cadence: 'daily' } } });
    for (const bad of [
      { ...digest, cadence: 'monthly' },
      { ...digest, weekday: 7 },
      { ...digest, weekday: -1 },
      { ...digest, hour: 24 },
      { ...digest, hour: 7.5 },
      { ...digest, timeZone: 'Mars/Olympus' },
      { ...digest, timeZone: '' },
      { cadence: 'daily', hour: 7, timeZone: 'UTC' },
      { ...digest, extra: true },
    ]) {
      expect(UpdateCommunity.safeParse({ settings: { digest: bad } }).success).toBe(false);
    }
  });

  it('reads post dates as RFC 3339 date-times only', () => {
    const post = {
      spaceId: 'spc_1',
      title: 'Hello',
      body: '',
      topicId: null,
      coverAssetId: null,
      mode: 'schedule',
      scheduledAt: '2026-10-29T14:00:00+02:00',
    };
    expect(CreatePost.parse(post).scheduledAt).toEqual(AT);
    expect(CreatePost.safeParse({ ...post, scheduledAt: 0 }).success).toBe(false);
    expect(SchedulePost.safeParse({ scheduledAt: 'tomorrow' }).success).toBe(false);
  });

  it('caps the free-form extra JSON on posts and profiles', () => {
    const big = { notes: 'x'.repeat(16 * 1024) };
    expect(UpdateProfile.safeParse({ extra: big }).success).toBe(false);
    expect(UpdateProfile.safeParse({ extra: { notes: 'short' } }).success).toBe(true);
    expect(
      CreatePost.safeParse({
        title: 'Hello',
        body: '',
        topicId: null,
        coverAssetId: null,
        mode: 'draft',
        scheduledAt: null,
        extra: big,
      }).success,
    ).toBe(false);
  });

  it('caps upload filenames', () => {
    const upload = { contentType: 'image/png' };
    expect(RequestUpload.safeParse({ ...upload, filename: 'a.png' }).success).toBe(true);
    expect(RequestUpload.safeParse({ ...upload, filename: 'x'.repeat(256) }).success).toBe(false);
  });

  it('keeps the org of a profile photo out of the profile', () => {
    const profile = {
      userId: 'usr_1',
      displayName: null,
      headline: null,
      bio: null,
      imageAssetId: null,
      imageUrl: null,
      extra: {},
      createdAt: AT,
      updatedAt: AT,
    };
    expect(ProfileDetail.parse(profile)).toEqual(profile);
    expect(ProfileDetail.safeParse({ ...profile, imageAssetOrgId: 'org_1' }).success).toBe(false);
  });
});
