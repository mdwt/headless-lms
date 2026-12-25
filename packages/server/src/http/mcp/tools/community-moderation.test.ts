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
  createdAt: AT,
  updatedAt: AT,
};
const FLAGS = {
  rows: [
    {
      type: 'comment',
      item: {
        id: 'cmt_1',
        postId: 'pst_1',
        postTitle: 'Welcome',
        body: 'Buy now',
        status: 'published',
        author: person('ou_emma', 'Emma'),
        mentions: [],
        createdAt: AT,
      },
      space: { id: 'spc_1', name: 'General' },
      flags: [
        { id: 'crp_1', reporter: person('ou_oliver', 'Oliver'), reason: 'spam', createdAt: AT },
      ],
      flaggedAt: AT,
    },
  ],
  total: 1,
  page: 1,
  pageSize: 20,
  counts: { post: 0, comment: 1, message: 0 },
};
const MESSAGE = {
  id: 'msg_1',
  communityId: 'cmy_1',
  chatId: 'cht_1',
  orgUserId: 'ou_oliver',
  body: 'Or else',
  replyToId: null,
  clientId: null,
  editedAt: null,
  deletedAt: null,
  createdAt: AT,
  updatedAt: AT,
  sender: person('ou_oliver', 'Oliver'),
  attachments: [],
  reactions: {},
  viewerReaction: null,
  mentions: [],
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
    expected: ['cmy_1', { status: ['pending'], sort: 'createdAt', page: 1, pageSize: 20 }, OWNER],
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
    tool: 'approve_post',
    args: { postId: 'pst_1' },
    service: 'posts.approve',
    expected: ['pst_1', OWNER],
    reads: getPost,
  },
  {
    tool: 'resolve_post_flags',
    args: { postId: 'pst_1', resolution: 'dismissed' },
    service: 'posts.resolveFlags',
    expected: ['pst_1', 'dismissed', OWNER],
    reads: getPost,
  },
  {
    tool: 'remove_post',
    args: { postId: 'pst_1' },
    service: 'posts.remove',
    expected: ['pst_1', OWNER],
    reads: getPost,
  },
  {
    tool: 'remove_post',
    args: { postId: 'pst_draft' },
    service: 'posts.remove',
    expected: ['pst_draft', OWNER],
    returns: null,
    shown: undefined,
  },
  {
    tool: 'restore_post',
    args: { postId: 'pst_1' },
    service: 'posts.restore',
    expected: ['pst_1', OWNER],
    reads: getPost,
  },
  {
    tool: 'resolve_message_flags',
    args: { messageId: 'msg_1', resolution: 'dismissed' },
    service: 'chats.resolveMessageFlags',
    expected: ['msg_1', 'dismissed', OWNER],
    returns: undefined,
    reads: {
      service: 'queries.chats.getMessage',
      expected: ['msg_1', OWNER],
      returns: MESSAGE,
    },
  },
  {
    tool: 'lock_chat',
    args: { chatId: 'cht_1' },
    service: 'chats.lock',
    expected: ['cht_1', OWNER],
    returns: { id: 'cht_1', lockedAt: '2026-11-05T09:00:00.000Z' },
    shown: undefined,
  },
  {
    tool: 'unlock_chat',
    args: { chatId: 'cht_1' },
    service: 'chats.unlock',
    expected: ['cht_1', OWNER],
    returns: { id: 'cht_1', lockedAt: null },
    shown: undefined,
  },
];

describe('community moderation tools', () => {
  it('name their operation and hints', () => {
    expect(toolSpecs(communityModerationTools)).toEqual([
      ['list_flags', 'read', true, false],
      ['list_posts', 'read', true, false],
      ['get_post', 'read', true, false],
      ['approve_post', 'write', true, false],
      ['resolve_post_flags', 'write', true, false],
      ['remove_post', 'destructive', true, false],
      ['restore_post', 'write', true, false],
      ['resolve_message_flags', 'write', true, false],
      ['lock_chat', 'destructive', true, false],
      ['unlock_chat', 'write', true, false],
    ]);
  });

  it.each(cases)('$tool calls $service once', (c) => runCase(communityModerationTools, c));
});
