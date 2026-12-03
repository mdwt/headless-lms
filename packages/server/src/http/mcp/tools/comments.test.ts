import { describe, expect, it } from 'vitest';
import type { CommentModerationItem, CommentListItem } from '@headless-lms/core/types';
import { OWNER, runCase, toolSpecs, type ToolCase } from '../test-support.js';
import { commentTools } from './comments.js';

const NOW = new Date('2026-11-11T10:00:00.000Z');
const SARAH = {
  id: 'ou_sarah',
  firstName: 'Sarah',
  lastName: 'Lee',
  displayName: 'Sarah Lee',
  headline: null,
  image: null,
  imageAssetId: null,
  team: false,
  roleName: null,
};
const COMMENT: CommentListItem = {
  id: 'cmt_1',
  parentId: null,
  activity: { id: 'act_1', title: 'Greetings', courseId: 'crs_1', courseTitle: 'Spanish Basics' },
  post: null,
  author: SARAH,
  body: 'When do we use usted?',
  status: 'published',
  removedBy: null,
  reactions: { '👍': 2 },
  viewerReaction: null,
  mentions: [],
  editedAt: null,
  createdAt: NOW,
  updatedAt: NOW,
};
const SHOWN = {
  ...COMMENT,
  createdAt: NOW.toISOString(),
  updatedAt: NOW.toISOString(),
};
const MODERATED: CommentModerationItem = {
  ...COMMENT,
  authorEmail: 'sarah@example.com',
  body: 'When do we use usted?',
  flags: [
    {
      id: 'crp_1',
      reporter: { ...SARAH, id: 'ou_james', firstName: 'James', displayName: 'James Park' },
      reason: 'Off topic',
      createdAt: NOW,
    },
  ],
};
const SHOWN_MODERATED = {
  ...SHOWN,
  authorEmail: MODERATED.authorEmail,
  body: MODERATED.body,
  flags: MODERATED.flags.map((flag) => ({ ...flag, createdAt: NOW.toISOString() })),
};
const getComment = {
  service: 'queries.comments.getComment',
  expected: ['cmt_1', OWNER],
  returns: COMMENT,
};

const cases: ToolCase[] = [
  {
    tool: 'list_comments',
    args: { flagged: 'true', courseId: 'crs_1', sort: '-updatedAt' },
    service: 'queries.comments.listComments',
    expected: [
      { page: 1, pageSize: 20, flagged: true, courseId: 'crs_1', sort: '-updatedAt' },
      OWNER,
    ],
    returns: {
      rows: [MODERATED],
      total: 1,
      page: 1,
      pageSize: 20,
      counts: { pending: 0, published: 1, removed: 0, flagged: 1 },
    },
    shown: {
      rows: [SHOWN_MODERATED],
      total: 1,
      page: 1,
      pageSize: 20,
      counts: { pending: 0, published: 1, removed: 0, flagged: 1 },
    },
  },
  {
    tool: 'create_activity_comment',
    args: { activityId: 'act_1', body: 'Thanks!', parentId: 'cmt_0' },
    service: 'discussion.postComment',
    expected: [{ activityId: 'act_1', parentId: 'cmt_0', body: 'Thanks!' }, OWNER],
    returns: 'cmt_1',
    reads: getComment,
  },
  {
    tool: 'create_post_comment',
    args: { postId: 'pst_1', body: 'Welcome!' },
    service: 'discussion.postComment',
    expected: [{ postId: 'pst_1', parentId: null, body: 'Welcome!' }, OWNER],
    returns: 'cmt_1',
    reads: getComment,
  },
  {
    tool: 'approve_comment',
    args: { commentId: 'cmt_1' },
    service: 'discussion.approve',
    expected: ['cmt_1', OWNER],
    returns: undefined,
    reads: getComment,
  },
  {
    tool: 'restore_comment',
    args: { commentId: 'cmt_1' },
    service: 'discussion.restore',
    expected: ['cmt_1', OWNER],
    returns: undefined,
    reads: getComment,
  },
  {
    tool: 'remove_comment',
    args: { commentId: 'cmt_1' },
    service: 'discussion.remove',
    expected: ['cmt_1', OWNER],
    returns: undefined,
    reads: getComment,
  },
  {
    tool: 'resolve_comment_flags',
    args: { commentId: 'cmt_1', resolution: 'dismissed' },
    service: 'discussion.resolveFlags',
    expected: ['cmt_1', 'dismissed', OWNER],
    returns: undefined,
    reads: getComment,
  },
];

describe('comment tools', () => {
  it('name their operation and hints', () => {
    expect(toolSpecs(commentTools)).toEqual([
      ['list_comments', 'read', true, false],
      ['create_activity_comment', 'write', false, false],
      ['create_post_comment', 'write', false, false],
      ['approve_comment', 'write', true, false],
      ['restore_comment', 'write', true, false],
      ['remove_comment', 'destructive', true, false],
      ['resolve_comment_flags', 'write', true, false],
    ]);
  });

  it.each(cases)('$tool calls $service once', (c) => runCase(commentTools, c));
});
