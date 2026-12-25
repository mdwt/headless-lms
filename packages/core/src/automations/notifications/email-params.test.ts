import { describe, expect, it } from 'vitest';
import type { StoredNotification } from '../../shared/ports.js';
import { emailParams } from './email-params.js';

function notification(over: Partial<StoredNotification> = {}): StoredNotification {
  return {
    id: 'ntf_1',
    orgId: 'org_1',
    userId: 'usr_sarah',
    type: 'comment.created',
    scope: 'space',
    reasons: ['comment_author'],
    matchedReason: 'comment_author',
    category: 'replies_to_my_comments',
    communityId: 'cmy_1',
    spaceId: 'spc_2',
    actorId: 'ou_james',
    subject: { type: 'comment', id: 'cmt_1' },
    parent: { type: 'post', id: 'pst_1' },
    display: { postTitle: 'My first recording', commenterName: 'James', excerpt: 'Nice' },
    createdAt: new Date('2026-11-01T09:00:00Z'),
    ...over,
  };
}

describe('emailParams', () => {
  it('builds reply params from the comment, its post, and the display text', () => {
    expect(emailParams('replyToYourComment', notification())).toEqual({
      commentId: 'cmt_1',
      postId: 'pst_1',
      communityId: 'cmy_1',
      postTitle: 'My first recording',
      commenterName: 'James',
      excerpt: 'Nice',
    });
  });

  it('uses an empty string when a template string is missing', () => {
    expect(
      emailParams(
        'replyToYourComment',
        notification({ display: { postTitle: 'My first recording' } }),
      ).commenterName,
    ).toBe('');
  });

  it('builds access granted from the content subject without a second id', () => {
    expect(
      emailParams(
        'accessGranted',
        notification({
          subject: { type: 'course', id: 'crs_1' },
          parent: null,
          communityId: null,
          spaceId: null,
          display: { contentTitle: 'Spanish in 90 Days', contentType: 'course', courseId: 'crs_1' },
        }),
      ),
    ).toEqual({
      contentTitle: 'Spanish in 90 Days',
      contentId: 'crs_1',
      contentType: 'course',
    });
  });

  it('keeps structured digest posts and drops a post that is not an object', () => {
    expect(
      emailParams(
        'digest',
        notification({
          scope: 'community',
          spaceId: null,
          subject: { type: 'community', id: 'cmy_1' },
          parent: null,
          display: {
            communityTitle: 'Spring cohort',
            from: '2026-11-01T00:00:00.000Z',
            to: '2026-11-08T00:00:00.000Z',
            posts: [
              {
                postId: 'pst_1',
                title: 'Hello',
                authorName: 'Sarah',
                spaceName: 'Practice',
                commentCount: 2,
              },
              'nope',
            ],
          },
        }),
      ).posts,
    ).toEqual([
      {
        postId: 'pst_1',
        title: 'Hello',
        authorName: 'Sarah',
        spaceName: 'Practice',
        commentCount: 2,
      },
    ]);
  });

  it('builds a chat mention and a post mention as different param shapes', () => {
    expect(
      emailParams(
        'mention',
        notification({
          scope: 'chat',
          spaceId: null,
          subject: { type: 'chat', id: 'cht_1' },
          parent: null,
          display: { authorName: 'James', excerpt: 'See you', chatTitle: 'Practice' },
        }),
      ),
    ).toEqual({
      authorName: 'James',
      excerpt: 'See you',
      communityId: 'cmy_1',
      chatTitle: 'Practice',
      chatId: 'cht_1',
    });
    expect(
      emailParams(
        'mention',
        notification({ display: { authorName: 'James', excerpt: 'Hi', postTitle: 'Recording' } }),
      ),
    ).toEqual({
      authorName: 'James',
      excerpt: 'Hi',
      communityId: 'cmy_1',
      postTitle: 'Recording',
      postId: 'pst_1',
      commentId: 'cmt_1',
    });
  });

  it('reads participant names only when every entry is a string', () => {
    expect(
      emailParams(
        'addedToGroupChat',
        notification({
          scope: 'chat',
          spaceId: null,
          subject: { type: 'chat', id: 'cht_1' },
          parent: null,
          display: { adderName: 'James', participantNames: ['James', 'Sarah'] },
        }),
      ).participantNames,
    ).toEqual(['James', 'Sarah']);
    expect(
      emailParams(
        'addedToGroupChat',
        notification({
          subject: { type: 'chat', id: 'cht_1' },
          parent: null,
          display: { adderName: 'James', participantNames: ['James', 2] },
        }),
      ).participantNames,
    ).toEqual([]);
  });

  it('refuses a template notifications do not send', () => {
    expect(() => emailParams('magicLink', notification())).toThrow(
      'magicLink is not a notification email',
    );
  });
});
