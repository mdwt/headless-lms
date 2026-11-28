import { describe, expect, it, vi } from 'vitest';
import { actorWith } from '../organizations/index.js';
import type { Actor, EffectivePermissions } from '../shared/actor.js';
import { ForbiddenError, NotFoundError } from '../shared/errors.js';
import { createFileUrls } from '../assets/index.js';
import type { OrgUserProfile } from '../organizations/index.js';
import type { MessageView, PostView } from '../types/index.js';
import type { Comment, CommentReport } from './model.js';
import type {
  FlaggedMessage,
  ModerationChat,
  ModerationItemRef,
  ModerationItemsScope,
} from './ports.js';
import { ModerationServiceImpl } from './moderation.js';
import { discussionRepository, profileReader } from './testing.js';

const ORG = 'org_1';
const AT = new Date('2026-05-01T09:00:00Z');
const LATER = new Date('2026-05-02T09:00:00Z');
const MODERATOR_ROLE = { key: 'moderator', name: 'Moderator', team: true };

const moderator = actorWith({
  id: 'ou_mod',
  orgId: ORG,
  content: { cmy_1: ['communities:moderate'] },
  contentRoles: { cmy_1: MODERATOR_ROLE },
});
const member = actorWith({ id: 'ou_member', orgId: ORG });
const elsewhere = actorWith({
  id: 'ou_elsewhere',
  orgId: ORG,
  content: { cmy_2: ['communities:moderate'] },
});

function profile(id: string, firstName: string): OrgUserProfile {
  return {
    id,
    status: 'active',
    firstName,
    lastName: 'Jones',
    email: `${id}@example.com`,
    image: null,
    displayName: null,
    headline: null,
    bio: null,
    imageAssetOrgId: null,
    imageAssetId: null,
  };
}

const PROFILES: Record<string, OrgUserProfile> = {
  ou_sarah: profile('ou_sarah', 'Sarah'),
  ou_james: profile('ou_james', 'James'),
  ou_emma: profile('ou_emma', 'Emma'),
  ou_mod: profile('ou_mod', 'Oliver'),
};

function post(id: string, status: PostView['status']): PostView {
  return {
    orgId: ORG,
    id,
    communityId: 'cmy_1',
    spaceId: 'spc_1',
    orgUserId: 'ou_sarah',
    status,
    title: `Post ${id}`,
  } as PostView;
}

const comment: Comment = {
  id: 'cmt_1',
  orgId: ORG,
  activityId: null,
  postId: 'pst_2',
  communityId: 'cmy_1',
  parentId: null,
  orgUserId: 'ou_james',
  body: 'Buy now',
  status: 'published',
  removedBy: null,
  createdAt: AT,
  updatedAt: AT,
};

const commentReport: CommentReport = {
  id: 'crp_1',
  orgId: ORG,
  commentId: 'cmt_1',
  orgUserId: 'ou_emma',
  reason: 'spam',
  resolvedAt: null,
  resolution: null,
  resolvedBy: null,
  createdAt: LATER,
  updatedAt: LATER,
};

const flaggedMessage: FlaggedMessage = {
  message: { id: 'msg_1', orgUserId: 'ou_emma', communityId: 'cmy_1', body: 'Rude' } as MessageView,
  chat: { id: 'cht_1', memberCount: 3 } as ModerationChat,
  flags: [
    {
      orgId: ORG,
      id: 'mfl_1',
      communityId: 'cmy_1',
      messageId: 'msg_1',
      orgUserId: 'ou_sarah',
      reason: 'rude',
      resolvedAt: null,
      resolution: null,
      resolvedBy: null,
      createdAt: LATER,
      updatedAt: LATER,
    },
  ],
};

const REFS: ModerationItemRef[] = [
  { kind: 'pending_post', id: 'pst_1', spaceId: 'spc_1', createdAt: AT },
  { kind: 'flagged_post', id: 'pst_2', spaceId: 'spc_1', createdAt: AT },
  { kind: 'flagged_comment', id: 'cmt_1', spaceId: 'spc_1', postId: 'pst_2', createdAt: LATER },
  { kind: 'flagged_message', id: 'msg_1', spaceId: null, createdAt: LATER },
];

function harness(options?: { member?: boolean }) {
  const listModerationItems = vi.fn(async (_orgId: string, query: ModerationItemsScope) => ({
    rows: REFS,
    total: 4,
    page: query.page,
    pageSize: query.pageSize,
  }));
  const repo = discussionRepository({
    listModerationItems,
    async listOpenPostFlagsOn(_orgId, postIds) {
      return postIds.includes('pst_2')
        ? [
            {
              orgId: ORG,
              id: 'pfl_1',
              postId: 'pst_2',
              orgUserId: 'ou_emma',
              reason: 'off topic',
              resolvedAt: null,
              resolution: null,
              resolvedBy: null,
              createdAt: AT,
              updatedAt: AT,
            },
          ]
        : [];
    },
    async findComments(_orgId, ids) {
      return ids.includes('cmt_1') ? [comment] : [];
    },
    async listOpenCommentReports(_orgId, ids) {
      return ids.includes('cmt_1') ? [commentReport] : [];
    },
    async pendingPostCounts() {
      return { spc_1: 2 };
    },
    async flaggedPostCounts() {
      return { spc_2: 1 };
    },
    async flaggedCommentCounts() {
      return { spc_1: 3 };
    },
    async flaggedMessageCount() {
      return 4;
    },
  });
  const posts = {
    moderationPosts: vi.fn(async (_communityId: string, ids: string[]) =>
      ids.map((id) => post(id, id === 'pst_1' ? 'pending' : 'published')),
    ),
  };
  const chats = {
    flaggedMessages: vi.fn(async (_communityId: string, ids: string[]) =>
      ids.includes('msg_1') ? [flaggedMessage] : [],
    ),
  };
  const access = {
    isCommunityMember: vi.fn(async () => options?.member ?? true),
    openSpaceIds: vi.fn(async () => ['spc_1', 'spc_2']),
    openCommunityIds: vi.fn(async () => ['cmy_2', 'cmy_1', 'cmy_3']),
    countCommunityMembers: vi.fn(async () => 7),
  };
  const permissionsOfMany = vi.fn(
    async (_orgId: string, ids: string[]) =>
      new Map(
        ids.map((id) => [id, (id === 'ou_mod' ? moderator : member).permissions] as const),
      ) as Map<string, EffectivePermissions>,
  );
  const spaces = {
    countSpaces: vi.fn(async (communityId: string, actor: Actor) => {
      if (
        !actor.permissions.has('communities:read', communityId) &&
        !actor.permissions.has('communities:moderate', communityId)
      ) {
        throw new ForbiddenError('You cannot see spaces');
      }
      return 2;
    }),
    spaceNames: vi.fn(async (_communityId: string, ids: string[]) =>
      Object.fromEntries(ids.map((id) => [id, id === 'spc_1' ? 'Questions' : 'Show and tell'])),
    ),
    listContentTitles: vi.fn(async (_orgId: string, query: { ids?: string[] }) =>
      (query.ids ?? []).map((id) => ({ id, title: id === 'cmy_2' ? 'Alpha' : 'Pottery club' })),
    ),
  };
  const svc = new ModerationServiceImpl({
    repo,
    access,
    spaces,
    posts,
    chats,
    authors: { permissionsOfMany },
    profiles: profileReader(async () => PROFILES),
    fileUrls: createFileUrls((key) => `https://cdn.test/${key}`),
  });
  return { svc, listModerationItems, posts, chats, access, spaces };
}

const PAGE = { page: 1, pageSize: 20 };

describe('moderation items', () => {
  it('pages every kind with its content, its author and its flags as people', async () => {
    const { svc, listModerationItems, chats, spaces } = harness();
    const page = await svc.listItems('cmy_1', PAGE, moderator);
    expect(listModerationItems).toHaveBeenCalledWith(ORG, {
      ...PAGE,
      communityId: 'cmy_1',
      spaceIds: ['spc_1', 'spc_2'],
      messages: true,
      direction: 'asc',
    });
    expect(chats.flaggedMessages).toHaveBeenCalledWith('cmy_1', ['msg_1'], moderator);
    expect(spaces.spaceNames).toHaveBeenCalledTimes(1);
    expect(spaces.spaceNames).toHaveBeenCalledWith('cmy_1', ['spc_1'], moderator);
    expect(page.total).toBe(4);
    expect(page.rows.map((row) => row.kind)).toEqual([
      'pending_post',
      'flagged_post',
      'flagged_comment',
      'flagged_message',
    ]);
    const sarah = {
      id: 'ou_sarah',
      firstName: 'Sarah',
      lastName: 'Jones',
      email: 'ou_sarah@example.com',
      image: null,
    };
    expect(page.rows[0]).toMatchObject({
      spaceId: 'spc_1',
      spaceName: 'Questions',
      post: { id: 'pst_1' },
      person: sarah,
      flags: [],
    });
    expect(page.rows[1]).toMatchObject({
      post: { id: 'pst_2' },
      flags: [{ id: 'pfl_1', reason: 'off topic', person: { id: 'ou_emma' } }],
    });
    expect(page.rows[2]).toMatchObject({
      spaceId: 'spc_1',
      spaceName: 'Questions',
      createdAt: LATER,
      comment: { id: 'cmt_1', postId: 'pst_2', body: 'Buy now', status: 'published' },
      person: { id: 'ou_james', email: 'ou_james@example.com' },
      flags: [{ id: 'crp_1', reason: 'spam', person: { id: 'ou_emma' } }],
    });
    expect(page.rows[3]).toMatchObject({
      spaceId: null,
      spaceName: null,
      message: { id: 'msg_1' },
      chat: { id: 'cht_1' },
      person: { id: 'ou_emma' },
      flags: [{ id: 'mfl_1', person: sarah }],
    });
  });

  it('keeps every row the page read, leaving out only an item deleted since', async () => {
    const { svc, posts } = harness();
    posts.moderationPosts.mockImplementationOnce(async (_communityId: string, ids: string[]) =>
      ids.filter((id) => id !== 'pst_2').map((id) => post(id, 'pending')),
    );
    const page = await svc.listItems('cmy_1', PAGE, moderator);
    expect(page.rows.map((row) => row.kind)).toEqual([
      'pending_post',
      'flagged_comment',
      'flagged_message',
    ]);
    expect(page.rows[1]).toMatchObject({ comment: { id: 'cmt_1', postId: 'pst_2' } });
  });

  it('names people without their email on the member read', async () => {
    const { svc } = harness();
    const page = await svc.listMemberItems('cmy_1', PAGE, moderator);
    for (const row of page.rows) {
      expect(row.person).not.toHaveProperty('email');
      for (const flag of row.flags) {
        expect(flag.person).not.toHaveProperty('email');
      }
    }
    expect(page.rows[0]?.person).toMatchObject({ id: 'ou_sarah', firstName: 'Sarah', team: false });
  });

  it('filters by space, kind and search, newest first on request', async () => {
    const { svc, listModerationItems } = harness();
    await svc.listItems(
      'cmy_1',
      { ...PAGE, spaceId: 'spc_2', kind: 'flagged_comment', search: ' buy ', sort: '-createdAt' },
      moderator,
    );
    expect(listModerationItems).toHaveBeenLastCalledWith(ORG, {
      ...PAGE,
      communityId: 'cmy_1',
      spaceIds: ['spc_2'],
      messages: false,
      kind: 'flagged_comment',
      search: 'buy',
      direction: 'desc',
    });
  });

  it('answers not found for a space the moderator cannot open in the community', async () => {
    const { svc } = harness();
    await expect(
      svc.listItems('cmy_1', { ...PAGE, spaceId: 'spc_other' }, moderator),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it('refuses anyone who does not moderate the community, and a moderator who is not in it', async () => {
    const { svc, listModerationItems } = harness();
    for (const actor of [member, elsewhere]) {
      await expect(svc.listItems('cmy_1', PAGE, actor)).rejects.toBeInstanceOf(ForbiddenError);
      await expect(svc.moderationCounts('cmy_1', actor)).resolves.toBeNull();
    }
    expect(listModerationItems).not.toHaveBeenCalled();
    const outside = harness({ member: false });
    await expect(outside.svc.listItems('cmy_1', PAGE, moderator)).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it('gives no moderation counts to a community reader, nor to a moderator who is not in the community', async () => {
    const { svc, access } = harness();
    const reader = actorWith({
      id: 'ou_reader',
      orgId: ORG,
      content: { cmy_1: ['communities:read'] },
    });
    await expect(svc.moderationCounts('cmy_1', reader)).resolves.toBeNull();
    expect(access.openSpaceIds).not.toHaveBeenCalled();
    const outside = harness({ member: false });
    await expect(outside.svc.moderationCounts('cmy_1', moderator)).resolves.toBeNull();
    expect(outside.access.openSpaceIds).not.toHaveBeenCalled();
  });

  it('summarizes every community the caller moderates as a member, by title', async () => {
    const { svc } = harness();
    const scoped = actorWith({
      id: 'ou_mod',
      orgId: ORG,
      content: { cmy_1: ['communities:moderate'], cmy_2: ['communities:moderate'] },
    });
    const summary = await svc.summary(scoped);
    expect(summary.communities.map((row) => [row.communityId, row.title, row.spaces])).toEqual([
      ['cmy_2', 'Alpha', 2],
      ['cmy_1', 'Pottery club', 2],
    ]);
    expect(summary.communities[1]?.moderation?.flaggedMessages).toBe(4);
    expect(summary.communities.map((row) => row.members)).toEqual([null, null]);
    const lead = actorWith({
      id: 'ou_mod',
      orgId: ORG,
      org: ['access:read'],
      content: { cmy_1: ['communities:moderate'] },
    });
    const led = await svc.summary(lead);
    expect(led.communities.map((row) => [row.communityId, row.members])).toEqual([['cmy_1', 7]]);
    await expect(svc.summary(member)).resolves.toEqual({ communities: [] });
  });

  it('counts the items per space and kind, and the flagged messages', async () => {
    const { svc } = harness();
    await expect(svc.moderationCounts('cmy_1', moderator)).resolves.toEqual({
      spaces: [
        { spaceId: 'spc_1', pendingPosts: 2, flaggedPosts: 0, flaggedComments: 3 },
        { spaceId: 'spc_2', pendingPosts: 0, flaggedPosts: 1, flaggedComments: 0 },
      ],
      flaggedMessages: 4,
    });
  });
});
