import { describe, expect, it } from 'vitest';
import { OWNER, runCase, toolSpecs, type ToolCase } from '../test-support.js';
import { communityModerationTools } from './community-moderation.js';

const AT = new Date('2026-10-29T12:00:00.000Z');
const person = (id: string, firstName: string) => ({
  id,
  firstName,
  lastName: null,
  displayName: firstName,
  headline: null,
  image: null,
  imageAssetId: null,
  imageUrl: null,
  team: false,
  roleName: null,
});
const POST = {
  orgId: 'org_1',
  id: 'pst_1',
  communityId: 'cmy_1',
  spaceId: 'spc_1',
  space: { id: 'spc_1', name: 'General' },
  orgUserId: 'ou_emma',
  author: person('ou_emma', 'Emma'),
  topicId: null,
  title: 'Welcome',
  body: 'Hola',
  extra: {},
  coverAssetId: null,
  coverUrl: null,
  status: 'pending',
  scheduledAt: null,
  publishedAt: null,
  removedBy: null,
  pinned: false,
  commentsClosed: null,
  reactionsEnabled: null,
  assets: {},
  reactions: {},
  viewerReaction: null,
  commentCount: 0,
  subscription: null,
  bookmarked: false,
  mentions: [],
  flags: [{ id: 'pfl_1', reporter: person('ou_oliver', 'Oliver'), reason: 'rude', createdAt: AT }],
  createdAt: AT,
  updatedAt: AT,
};
const FLAGS = {
  rows: [
    {
      id: 'crp_1',
      reporter: person('ou_oliver', 'Oliver'),
      reason: 'spam',
      createdAt: AT,
      type: 'comment',
      item: {
        id: 'cmt_1',
        postId: 'pst_1',
        postTitle: 'Welcome',
        body: 'Buy now',
        status: 'published',
        author: person('ou_emma', 'Emma'),
        createdAt: AT,
      },
      space: { id: 'spc_1', name: 'General' },
    },
  ],
  total: 1,
  page: 1,
  pageSize: 20,
  counts: { post: 0, comment: 1, message: 0 },
};
const getPost = {
  service: 'queries.posts.getPost',
  expected: ['pst_1', OWNER],
  returns: POST,
};

const cases: ToolCase[] = [
  {
    tool: 'list_flags',
    args: { communityId: 'cmy_1', type: 'comment', spaceId: 'spc_1', page: 1, pageSize: 20 },
    service: 'queries.flags.listFlags',
    expected: ['cmy_1', { type: 'comment', spaceId: 'spc_1', page: 1, pageSize: 20 }, OWNER],
    returns: FLAGS,
  },
  {
    tool: 'list_posts',
    args: { communityId: 'cmy_1', status: 'pending', sort: 'createdAt' },
    service: 'queries.posts.listPosts',
    expected: [
      'cmy_1',
      { status: ['pending'], sort: 'createdAt', page: 1, pageSize: 20 },
      OWNER,
    ],
    returns: { rows: [POST], total: 1, page: 1, pageSize: 20 },
  },
  {
    tool: 'get_post',
    args: { postId: 'pst_1' },
    service: 'queries.posts.getPost',
    expected: ['pst_1', OWNER],
    returns: POST,
  },
  {
    tool: 'get_message_moderation_queue',
    args: { communityId: 'cmy_1' },
    service: 'chats.messageQueue',
    expected: ['cmy_1', OWNER],
  },
  {
    tool: 'approve_post',
    args: { postId: 'pst_1' },
    service: 'posts.approve',
    expected: ['pst_1', OWNER],
    reads: getPost,
  },
  {
    tool: 'dismiss_post_flags',
    args: { postId: 'pst_1', resolution: 'dismissed' },
    service: 'posts.resolveFlags',
    expected: ['pst_1', 'dismissed', OWNER],
    returns: undefined,
  },
  {
    tool: 'remove_post',
    args: { postId: 'pst_1' },
    service: 'posts.remove',
    expected: ['pst_1', OWNER],
    reads: getPost,
  },
  {
    tool: 'restore_post',
    args: { postId: 'pst_1' },
    service: 'posts.restore',
    expected: ['pst_1', OWNER],
    reads: getPost,
  },
  {
    tool: 'dismiss_post_comment_flags',
    args: { communityId: 'cmy_1', commentId: 'cmt_1' },
    service: 'discussion.resolveReports',
    expected: ['cmt_1', { communityId: 'cmy_1' }, OWNER],
    returns: undefined,
  },
  {
    tool: 'remove_post_comment',
    args: { communityId: 'cmy_1', commentId: 'cmt_1' },
    service: 'discussion.remove',
    expected: ['cmt_1', { communityId: 'cmy_1' }, OWNER],
  },
  {
    tool: 'restore_post_comment',
    args: { communityId: 'cmy_1', commentId: 'cmt_1' },
    service: 'discussion.restore',
    expected: ['cmt_1', { communityId: 'cmy_1' }, OWNER],
  },
  {
    tool: 'dismiss_message_flags',
    args: { communityId: 'cmy_1', messageId: 'msg_1', resolution: 'dismissed' },
    service: 'chats.resolveMessageFlags',
    expected: ['msg_1', 'dismissed', 'cmy_1', OWNER],
    returns: undefined,
  },
  {
    tool: 'lock_chat',
    args: { communityId: 'cmy_1', chatId: 'cht_1' },
    service: 'chats.lock',
    expected: ['cht_1', 'cmy_1', OWNER],
  },
  {
    tool: 'unlock_chat',
    args: { communityId: 'cmy_1', chatId: 'cht_1' },
    service: 'chats.unlock',
    expected: ['cht_1', 'cmy_1', OWNER],
  },
];

describe('community moderation tools', () => {
  it('name their operation and hints', () => {
    expect(toolSpecs(communityModerationTools)).toEqual([
      ['list_flags', 'read', true, false],
      ['list_posts', 'read', true, false],
      ['get_post', 'read', true, false],
      ['get_message_moderation_queue', 'read', true, false],
      ['approve_post', 'write', true, false],
      ['dismiss_post_flags', 'write', true, false],
      ['remove_post', 'destructive', true, false],
      ['restore_post', 'write', true, false],
      ['dismiss_post_comment_flags', 'write', true, false],
      ['remove_post_comment', 'destructive', true, false],
      ['restore_post_comment', 'write', true, false],
      ['dismiss_message_flags', 'write', true, false],
      ['lock_chat', 'destructive', true, false],
      ['unlock_chat', 'write', true, false],
    ]);
  });

  it.each(cases)('$tool calls $service once', (c) => runCase(communityModerationTools, c));
});
