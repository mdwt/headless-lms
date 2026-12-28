import { describe, it, expect } from 'vitest';
import { DiscussionServiceImpl, DEFAULT_SETTINGS } from './service.js';
import type {
  Actor,
  ActivityGetter,
  AuthorPermissionReader,
  ContentAccessReader,
  DiscussionRepository,
  DiscussionUnitOfWork,
} from './ports.js';
import { discussionRepository } from './testing.js';
import type { OrgUser } from '../organizations/index.js';
import type { ActivityCommentsRule, Comment, CommentFlag, CommentSettings } from './model.js';
import type { NewDiscussionEvent } from './events.js';
import type { ReactionEmoji } from './types.js';
import { actorWith, type ActorShape } from '../organizations/index.js';
import type { CourseSettings, PostStatus } from '../types/index.js';
import {
  ConflictError,
  NotFoundError,
  ForbiddenError,
  InvalidInputError,
} from '../shared/errors.js';

function mentionStore() {
  const rows: { itemType: string; itemId: string; orgUserId: string; createdAt: Date }[] = [];
  const of = (itemType: string, itemId: string) =>
    rows.filter((row) => row.itemType === itemType && row.itemId === itemId);
  const repo = {
    async mentionsOfItem(_orgId, itemType, itemId) {
      return of(itemType, itemId).map((row) => row.orgUserId);
    },
    async syncMentions(_orgId, itemType, itemId, orgUserIds, at) {
      for (const row of of(itemType, itemId)) {
        if (!orgUserIds.includes(row.orgUserId)) {
          rows.splice(rows.indexOf(row), 1);
        }
      }
      const before = of(itemType, itemId).map((row) => row.orgUserId);
      const added = orgUserIds.filter((orgUserId) => !before.includes(orgUserId));
      rows.push(...added.map((orgUserId) => ({ itemType, itemId, orgUserId, createdAt: at })));
      return added;
    },
    async removeMentions(_orgId, itemType, itemId) {
      for (const row of of(itemType, itemId)) {
        rows.splice(rows.indexOf(row), 1);
      }
    },
  } satisfies Partial<DiscussionRepository>;
  return { rows, repo };
}

const INSTRUCTOR = { key: 'instructor', name: 'Instructor', team: true };
const MODERATOR = { key: 'moderator', name: 'Moderator', team: true };

/** Everyone a test acts as, so the fake permission reader can resolve them
 *  as other people too. */
const people = new Map<string, Actor>();

function person(shape: ActorShape & { id: string }): Actor {
  const actor = actorWith({ orgId: 'o1', ...shape });
  people.set(actor.id, actor);
  return actor;
}

const learner = person({ id: 'ou_learner' });
const other = person({ id: 'ou_other' });
/** Moderates the lesson comments of c1, and nothing else. */
const staff = person({
  id: 'ou_staff',
  content: { c1: ['courses:moderate'] },
  contentRoles: { c1: INSTRUCTOR },
});
/** Moderates the lesson comments of c2 only. */
const elsewhere = person({
  id: 'ou_elsewhere',
  content: { c2: ['courses:moderate'] },
  contentRoles: { c2: INSTRUCTOR },
});
/** Moderates the lesson comments of every course. */
const moderator = person({ id: 'ou_moderator', org: ['courses:moderate'] });
/** Moderates the community cmy_1. */
const communityMod = person({
  id: 'ou_mod',
  content: { cmy_1: ['communities:moderate'] },
  contentRoles: { cmy_1: MODERATOR },
});
const admin = person({ id: 'ou_admin', org: ['courses:moderate', 'communities:moderate'] });
const outsider = person({ id: 'ou_out' });

export function fakeAuthors(): AuthorPermissionReader {
  return {
    async permissionsOfMany(_orgId, orgUserIds) {
      return new Map(
        orgUserIds.map((id) => [id, (people.get(id) ?? actorWith({ id })).permissions]),
      );
    },
    async actorFor(_orgId, orgUserId) {
      return people.get(orgUserId) ?? null;
    },
    systemActor: (orgId) => actorWith({ owner: true, id: 'system', orgId }),
  };
}

/** Every activity belongs to course c1 unless a test says otherwise. */
export function fakeRepo() {
  const comments: Comment[] = [];
  const reactions: { commentId: string; orgUserId: string; type: ReactionEmoji }[] = [];
  const flags: CommentFlag[] = [];
  const activityCourse = new Map<string, string>([
    ['a1', 'c1'],
    ['a2', 'c1'],
    ['b1', 'c2'],
  ]);

  const repo = {
    async insertComment(_orgId, comment) {
      comments.push({ ...comment });
      return comment;
    },
    async findComment(orgId, id) {
      return comments.find((c) => c.orgId === orgId && c.id === id) ?? null;
    },
    async commenterIds(orgId, target) {
      return [
        ...new Set(
          comments
            .filter(
              (c) =>
                c.orgId === orgId &&
                c.status === 'published' &&
                ('postId' in target
                  ? c.postId === target.postId
                  : c.activityId === target.activityId),
            )
            .flatMap((c) => (c.orgUserId ? [c.orgUserId] : [])),
        ),
      ].sort();
    },
    async updateComment(orgId, id, patch, status) {
      const c = comments.find((x) => x.orgId === orgId && x.id === id);
      if (!c || (status !== undefined && c.status !== status)) {
        return null;
      }
      Object.assign(c, patch);
      return { ...c };
    },
    async setCommentReaction(_orgId, commentId, orgUserId, type) {
      const i = reactions.findIndex((r) => r.commentId === commentId && r.orgUserId === orgUserId);
      if (i >= 0) {
        reactions.splice(i, 1);
      }
      if (type !== null) {
        reactions.push({ commentId, orgUserId, type });
      }
      return i < 0 && type !== null;
    },
    async insertCommentFlag(_orgId, flag) {
      const dup = flags.some(
        (f) => f.commentId === flag.commentId && f.orgUserId === flag.orgUserId && !f.resolvedAt,
      );
      if (dup) {
        return null;
      }
      flags.push({ ...flag });
      return flag;
    },
    async findOpenCommentFlag(orgId, commentId, orgUserId) {
      const found = flags.find(
        (f) =>
          f.orgId === orgId &&
          f.commentId === commentId &&
          f.orgUserId === orgUserId &&
          !f.resolvedAt,
      );
      return found ? { ...found } : null;
    },
    async resolveCommentFlags(orgId, commentId, resolved) {
      let count = 0;
      for (const f of flags) {
        if (f.orgId === orgId && f.commentId === commentId && !f.resolvedAt) {
          f.resolvedAt = resolved.resolvedAt;
          f.resolvedBy = resolved.resolvedBy;
          f.resolution = resolved.resolution;
          count += 1;
        }
      }
      return count;
    },
  } satisfies Partial<DiscussionRepository>;
  const orgUsers = {
    async getOrgUsersByIds(orgId: string, ids: string[]): Promise<OrgUser[]> {
      return ids.map((id) => ({
        id,
        orgId,
        userId: `usr_${id}`,
        status: 'active',
        createdAt: new Date(0),
        updatedAt: new Date(0),
      }));
    },
  };
  const row = (id: string): Comment => {
    const found = comments.find((c) => c.id === id);
    if (!found) {
      throw new Error(`comment ${id} was not saved`);
    }
    return found;
  };
  return { repo, orgUsers, comments, reactions, flags, activityCourse, row };
}

export function fakeSettings() {
  const rows = new Map<string, Partial<CourseSettings>>();
  return { settings: rows, rows };
}

export function fakeUow(
  repo: Partial<DiscussionRepository>,
  mentions: Partial<DiscussionRepository> = mentionStore().repo,
) {
  const appended: NewDiscussionEvent[] = [];
  const uow: DiscussionUnitOfWork = {
    run: (fn) =>
      fn({
        discussion: discussionRepository(repo, mentions),
        outbox: {
          append: async (events) => {
            appended.push(...(events as unknown as NewDiscussionEvent[]));
          },
        },
      }),
  };
  return { uow, appended };
}

export function fakeAccess() {
  const barred = new Set<string>();
  const access: ContentAccessReader & { canOpenSpace: () => Promise<boolean> } = {
    async hasAccess(_orgId, orgUserId, courseId) {
      return !barred.has(`${orgUserId}:${courseId}`);
    },
    async canOpenSpace() {
      return false;
    },
  };
  return {
    access,
    bar: (orgUserId: string, courseId: string) => barred.add(`${orgUserId}:${courseId}`),
  };
}

function fakeContent(
  activityCourse: Map<string, string>,
  activitySettings: Map<string, unknown>,
  courseSettings = new Map<string, Partial<CourseSettings>>(),
  draftCourses = new Set<string>(),
): ActivityGetter {
  return {
    async getCourseSettings(_orgId, courseId) {
      return (courseSettings.get(courseId) as CourseSettings | undefined) ?? null;
    },
    async lookupActivity(_orgId, activityId) {
      const courseId = activityCourse.get(activityId);
      return courseId
        ? ({ id: activityId, courseId, settings: activitySettings.get(activityId) ?? {} } as never)
        : null;
    },
    async lessonPublished(_orgId, activityId) {
      const courseId = activityCourse.get(activityId);
      const settings = activitySettings.get(activityId) as { published?: boolean } | undefined;
      return courseId !== undefined && !draftCourses.has(courseId) && settings?.published !== false;
    },
  };
}

type HarnessOptions = {
  transactional?: boolean;
  failAppendTypes?: readonly string[];
};

export function makeService(fake = fakeRepo(), gate = fakeAccess(), options: HarnessOptions = {}) {
  const mentions = mentionStore();
  const { uow: inner, appended } = fakeUow(fake.repo, mentions.repo);
  const batches: NewDiscussionEvent[][] = [];
  const tx = { open: false };
  const escapes: string[] = [];
  const uow: DiscussionUnitOfWork = options.transactional
    ? {
        run: async (fn) => {
          tx.open = true;
          const snapshot = fake.comments.map((comment) => ({ ...comment }));
          const flagSnapshot = fake.flags.map((flag) => ({ ...flag }));
          const pending: NewDiscussionEvent[] = [];
          try {
            const result = await fn({
              discussion: discussionRepository(fake.repo, mentions.repo),
              outbox: {
                append: async (events) => {
                  const batch = events as unknown as NewDiscussionEvent[];
                  pending.push(...batch);
                  if (batch.some((event) => options.failAppendTypes?.includes(event.type))) {
                    throw new Error('outbox failed');
                  }
                },
              },
            });
            if (pending.length > 0) {
              batches.push(pending);
              appended.push(...pending);
            }
            return result;
          } catch (err) {
            fake.comments.splice(0, fake.comments.length, ...snapshot);
            fake.flags.splice(0, fake.flags.length, ...flagSnapshot);
            throw err;
          } finally {
            tx.open = false;
          }
        },
      }
    : {
        run: async (fn) => {
          tx.open = true;
          try {
            return await inner.run(fn);
          } finally {
            tx.open = false;
          }
        },
      };
  const outsideTx = <T extends object>(name: string, port: T): T =>
    new Proxy(port, {
      get(target, key, receiver) {
        const value = Reflect.get(target, key, receiver) as unknown;
        if (typeof value !== 'function') {
          return value;
        }
        return (...args: unknown[]) => {
          if (tx.open) {
            escapes.push(`${name}.${String(key)}`);
          }
          return (value as (...a: unknown[]) => unknown).apply(target, args);
        };
      },
    });
  const { settings, rows } = fakeSettings();
  const activitySettings = new Map<string, unknown>();
  const draftCourses = new Set<string>();
  const service = new DiscussionServiceImpl({
    repo: discussionRepository(fake.repo, mentions.repo),
    access: outsideTx('access', gate.access),
    content: outsideTx(
      'content',
      fakeContent(fake.activityCourse, activitySettings, settings, draftCourses),
    ),
    posts: outsideTx('posts', {
      visible: async () => {
        throw new Error('no post');
      },
      find: async () => null,
    }),
    spaces: outsideTx('spaces', { spaceOpenersAmong: async () => [] }),
    authors: outsideTx('authors', fakeAuthors()),
    orgUsers: fake.orgUsers,
    uow,
  });
  return {
    service,
    escapes,
    appended,
    mentions,
    settings,
    settingsRows: rows,
    activitySettings,
    draftCourses,
    bar: gate.bar,
    batches,
    ...fake,
  };
}

async function setSettings(
  settings: Map<string, Partial<CourseSettings>>,
  courseId: string,
  patch: Partial<CommentSettings>,
): Promise<void> {
  const current = settings.get(courseId) ?? {};
  settings.set(courseId, {
    ...current,
    comments: { ...DEFAULT_SETTINGS, ...current.comments, ...patch },
  });
}

function setActivityComments(
  activitySettings: Map<string, unknown>,
  activityId: string,
  comments: ActivityCommentsRule,
): void {
  activitySettings.set(activityId, { comments });
}

/** A course with discussion switched on, ready to post into. */
async function openCourse(options?: HarnessOptions) {
  const s = makeService(fakeRepo(), fakeAccess(), options);
  await setSettings(s.settings, 'c1', { enabled: true });
  return s;
}

function say(service: DiscussionServiceImpl, activityId: string, actor: Actor = learner) {
  return service.postComment({ activityId, parentId: null, body: 'hello' }, actor);
}

describe('blank comments', () => {
  it('refuses a comment that holds only whitespace', async () => {
    const s = await openCourse();
    for (const body of ['', '   ', ' \n\t ']) {
      await expect(
        s.service.postComment({ activityId: 'a1', parentId: null, body }, learner),
      ).rejects.toBeInstanceOf(InvalidInputError);
    }
    expect(s.appended).toHaveLength(0);
  });

  it('refuses to edit a comment to whitespace and keeps the text', async () => {
    const s = await openCourse();
    const posted = await say(s.service, 'a1');
    await expect(s.service.edit(posted, '   ', learner)).rejects.toBeInstanceOf(InvalidInputError);
    expect(s.row(posted).body).toBe('hello');
  });
});

describe('settings', () => {
  it('is off for a course that has never been configured', async () => {
    const { service } = makeService();
    await expect(say(service, 'a1')).rejects.toThrow('Discussion is not open on this activity');
  });

  it('reads comment settings from under the course settings `comments` key', async () => {
    const { service, settings, row } = makeService();
    await setSettings(settings, 'c1', { enabled: true, requireReview: true });
    expect(row(await say(service, 'a1')).status).toBe('pending');
  });

  it('ignores sibling course settings that are not about comments', async () => {
    const { service, settings, row } = makeService();
    settings.set('c1', {
      transcriptDownloads: true,
      comments: { ...DEFAULT_SETTINGS, enabled: true },
    });
    expect(row(await say(service, 'a1')).status).toBe('published');
  });

  it('applies an activity override on top of the course settings', async () => {
    const { service, activitySettings } = await openCourse();
    setActivityComments(activitySettings, 'a1', 'never');
    await expect(say(service, 'a1')).rejects.toBeInstanceOf(ForbiddenError);
    await expect(say(service, 'a2')).resolves.toEqual(expect.any(String));
  });

  it('cannot be turned back on for an activity once the course switches it off', async () => {
    const { service, settings, activitySettings } = makeService();
    await setSettings(settings, 'c1', { enabled: false });
    setActivityComments(activitySettings, 'a1', 'always');
    await expect(say(service, 'a1')).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe('post', () => {
  it('publishes a learner comment when review is not required', async () => {
    const { service, row } = await openCourse();
    const id = await service.postComment(
      { activityId: 'a1', parentId: null, body: 'hello' },
      learner,
    );
    expect(row(id)).toMatchObject({
      id,
      status: 'published',
      orgUserId: learner.id,
      activityId: 'a1',
      postId: null,
      communityId: null,
      parentId: null,
      body: 'hello',
      removedBy: null,
    });
  });

  it('holds a learner comment pending when the course requires review', async () => {
    const { service, settings, row } = await openCourse();
    await setSettings(settings, 'c1', { requireReview: true });
    expect(row(await say(service, 'a1')).status).toBe('pending');
  });

  it('publishes a course moderator’s comment even when review is required', async () => {
    const { service, settings, row } = await openCourse();
    await setSettings(settings, 'c1', { requireReview: true });
    expect(row(await say(service, 'a1', staff)).status).toBe('published');
  });

  it('emits comment.created in the same transaction as the row', async () => {
    const { service, appended } = await openCourse();
    await say(service, 'a1');
    expect(appended.map((e) => e.type)).toEqual(['discussion.comment.created']);
  });

  it('refuses to post when the activity has comments switched off', async () => {
    const { service, activitySettings } = await openCourse();
    setActivityComments(activitySettings, 'a1', 'never');
    await expect(say(service, 'a1')).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('refuses to post for a learner without access to the course', async () => {
    const s = await openCourse();
    s.bar(learner.id, 'c1');
    await expect(say(s.service, 'a1')).rejects.toBeInstanceOf(NotFoundError);
  });

  it('refuses a grant holder on an unpublished lesson or a draft course, as the comment list does', async () => {
    const s = await openCourse();
    const posted = await say(s.service, 'a1');
    s.activitySettings.set('a1', { published: false });
    await expect(say(s.service, 'a1')).rejects.toBeInstanceOf(NotFoundError);
    await expect(s.service.setReaction(posted, '👍', other)).rejects.toBeInstanceOf(NotFoundError);
    await expect(s.service.flag(posted, 'spam', other)).rejects.toBeInstanceOf(NotFoundError);
    await expect(s.service.edit(posted, 'changed', learner)).rejects.toBeInstanceOf(NotFoundError);
    s.activitySettings.delete('a1');
    s.draftCourses.add('c1');
    await expect(say(s.service, 'a1')).rejects.toBeInstanceOf(NotFoundError);
    await expect(s.service.flag(posted, 'spam', other)).rejects.toBeInstanceOf(NotFoundError);
    const reader = person({ id: 'ou_draft_reader', content: { c1: ['courses:read'] } });
    await expect(say(s.service, 'a1', reader)).resolves.toEqual(expect.any(String));
    expect(s.appended.filter((event) => event.type === 'discussion.comment.created')).toHaveLength(
      2,
    );
  });

  it('lets a course moderator post without a grant', async () => {
    const s = await openCourse();
    s.bar(staff.id, 'c1');
    expect(s.row(await say(s.service, 'a1', staff)).orgUserId).toBe(staff.id);
  });

  it('refuses a reply when the course is not threaded', async () => {
    const { service, settings } = await openCourse();
    const root = await say(service, 'a1');
    await setSettings(settings, 'c1', { threaded: false });
    await expect(
      service.postComment({ activityId: 'a1', parentId: root, body: 'reply' }, learner),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('attaches a reply to its top-level comment', async () => {
    const { service, row } = await openCourse();
    const root = await say(service, 'a1');
    const reply = await service.postComment(
      { activityId: 'a1', parentId: root, body: 'reply' },
      other,
    );
    expect(row(reply)).toMatchObject({ parentId: root, activityId: 'a1', orgUserId: other.id });
  });

  it('refuses to nest a reply below a reply', async () => {
    const { service } = await openCourse();
    const root = await say(service, 'a1');
    const reply = await service.postComment(
      { activityId: 'a1', parentId: root, body: 'reply' },
      learner,
    );
    await expect(
      service.postComment({ activityId: 'a1', parentId: reply, body: 'deeper' }, learner),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('refuses a reply to a comment on another activity', async () => {
    const { service } = await openCourse();
    const root = await say(service, 'a1');
    await expect(
      service.postComment({ activityId: 'a2', parentId: root, body: 'reply' }, learner),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it('refuses a reply to a comment that is not published', async () => {
    const { service, settings } = await openCourse();
    await setSettings(settings, 'c1', { requireReview: true });
    const pending = await say(service, 'a1');
    await expect(
      service.postComment({ activityId: 'a1', parentId: pending, body: 'reply' }, other),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe('edit, remove, restore, approve', () => {
  it('lets the author revise their own comment', async () => {
    const { service, row } = await openCourse();
    const c = await say(service, 'a1');
    await service.edit(c, 'second', learner);
    expect(row(c).body).toBe('second');
  });

  it('marks a comment edited when the text changes', async () => {
    const { service, row } = await openCourse();
    const c = await say(service, 'a1');
    expect(row(c).editedAt).toBeNull();
    await service.edit(c, 'second', learner);
    expect(row(c).editedAt).toBeInstanceOf(Date);
  });

  it('leaves a comment unedited when the text is sent back unchanged', async () => {
    const { service, row } = await openCourse();
    const c = await say(service, 'a1');
    await service.edit(c, 'hello', learner);
    expect(row(c).editedAt).toBeNull();
  });

  it('refuses an edit by anyone else, moderators included', async () => {
    const { service, row } = await openCourse();
    const c = await say(service, 'a1');
    await expect(service.edit(c, 'x', staff)).rejects.toBeInstanceOf(ForbiddenError);
    expect(row(c).body).toBe('hello');
  });

  it('refuses to edit a removed comment', async () => {
    const { service } = await openCourse();
    const c = await say(service, 'a1');
    await service.remove(c, learner);
    await expect(service.edit(c, 'x', learner)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('rejects an edit when the comment was removed after it was loaded', async () => {
    const { service, repo, appended, row } = await openCourse();
    const c = await say(service, 'a1');
    const update = repo.updateComment.bind(repo);
    repo.updateComment = async (orgId, id, patch, status) => {
      row(c).status = 'removed';
      return update(orgId, id, patch, status);
    };
    await expect(service.edit(c, 'rewritten', learner)).rejects.toBeInstanceOf(ConflictError);
    expect(row(c)).toMatchObject({ status: 'removed', body: 'hello' });
    expect(appended.filter((event) => event.type === 'discussion.comment.updated')).toEqual([]);
  });

  it('lets the author or a moderator remove, but not a bystander', async () => {
    const { service, row } = await openCourse();
    const mine = await say(service, 'a1');
    const theirs = await say(service, 'a1', other);
    await service.remove(mine, learner);
    await service.remove(theirs, staff);
    expect(row(mine)).toMatchObject({ status: 'removed', removedBy: learner.id });
    expect(row(theirs)).toMatchObject({ status: 'removed', removedBy: staff.id, body: 'hello' });

    const third = await say(service, 'a1', other);
    await expect(service.remove(third, learner)).rejects.toBeInstanceOf(ForbiddenError);
    expect(row(third).status).toBe('published');
  });

  it('emits comment.removed once, and is idempotent on a second removal', async () => {
    const { service, appended, row } = await openCourse();
    const c = await say(service, 'a1');
    await service.remove(c, learner);
    await service.remove(c, staff);
    expect(appended.filter((e) => e.type === 'discussion.comment.removed')).toHaveLength(1);
    expect(row(c).removedBy).toBe(learner.id);
  });

  it('removes, restores and approves a comment once when two moderators act at the same time', async () => {
    const { service, settings, appended } = await openCourse();
    await setSettings(settings, 'c1', { requireReview: true });
    const c = await say(service, 'a1');
    const approvals = await Promise.allSettled([
      service.approve(c, staff),
      service.approve(c, staff),
    ]);
    expect(approvals.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    await Promise.all([service.remove(c, staff), service.remove(c, staff)]);
    await Promise.all([service.restore(c, staff), service.restore(c, staff)]);
    expect(
      appended
        .map((event) => event.type)
        .filter((type) =>
          [
            'discussion.comment.published',
            'discussion.comment.removed',
            'discussion.comment.restored',
          ].includes(type),
        ),
    ).toEqual([
      'discussion.comment.published',
      'discussion.comment.removed',
      'discussion.comment.restored',
    ]);
  });

  it('reads who can open the lesson before the transaction when a comment with mentions is approved', async () => {
    const { service, settings, escapes, appended } = await openCourse();
    await setSettings(settings, 'c1', { requireReview: true });
    const c = await service.postComment(
      { activityId: 'a1', parentId: null, body: `Thanks <@${staff.id}>` },
      learner,
    );
    await service.approve(c, staff);
    expect(appended.filter((e) => e.type === 'discussion.comment.published')).toHaveLength(1);
    expect(escapes).toEqual([]);
  });

  it('lets only a moderator restore or approve', async () => {
    const { service, settings, row } = await openCourse();
    await setSettings(settings, 'c1', { requireReview: true });
    const c = await say(service, 'a1');
    await expect(service.approve(c, learner)).rejects.toBeInstanceOf(ForbiddenError);
    await service.approve(c, staff);
    expect(row(c).status).toBe('published');

    await service.remove(c, staff);
    await expect(service.restore(c, learner)).rejects.toBeInstanceOf(ForbiddenError);
    expect(row(c).status).toBe('removed');
    await service.restore(c, staff);
    expect(row(c).status).toBe('published');
  });

  it('refuses to approve a comment that is not pending', async () => {
    const { service } = await openCourse();
    const c = await say(service, 'a1');
    await expect(service.approve(c, staff)).rejects.toBeInstanceOf(ConflictError);
  });

  it('clears removedBy when a comment is restored', async () => {
    const { service, row } = await openCourse();
    const c = await say(service, 'a1');
    await service.remove(c, staff);
    await service.restore(c, staff);
    expect(row(c).removedBy).toBeNull();
  });

  it('writes the restored status and comment.restored in one transaction', async () => {
    const { service, appended, batches, row } = await openCourse({ transactional: true });
    const root = await say(service, 'a1', other);
    const reply = await service.postComment(
      { activityId: 'a1', parentId: root, body: `thanks <@${staff.id}>` },
      learner,
    );
    await service.remove(reply, staff);
    const written = appended.length;
    const committed = batches.length;
    await service.restore(reply, staff);

    expect(row(reply)).toMatchObject({ status: 'published', removedBy: null });
    const events = appended.slice(written);
    expect(events.map((event) => event.type)).toEqual(['discussion.comment.restored']);
    expect(events[0]).toMatchObject({
      type: 'discussion.comment.restored',
      metadata: { actorId: staff.id },
      data: {
        id: reply,
        parentId: root,
        status: 'published',
        removedBy: null,
      },
    });
    expect(events[0]?.data).not.toHaveProperty('mentionedOrgUserIds');
    expect(batches.slice(committed)).toEqual([events]);
    expect(appended.filter((event) => event.type === 'discussion.comment.published')).toEqual([]);

    await service.restore(reply, staff);
    expect(appended).toHaveLength(written + 1);
    expect(batches).toHaveLength(committed + 1);
    expect(row(reply).status).toBe('published');
  });

  it('rolls the status change and comment.restored back together when the append fails', async () => {
    const { service, appended, row } = await openCourse({
      transactional: true,
      failAppendTypes: ['discussion.comment.restored'],
    });
    const c = await say(service, 'a1');
    await service.remove(c, staff);
    expect(row(c)).toMatchObject({ status: 'removed', removedBy: staff.id });

    await expect(service.restore(c, staff)).rejects.toThrow('outbox failed');

    expect(row(c)).toMatchObject({ status: 'removed', removedBy: staff.id });
    expect(appended.map((event) => event.type)).toEqual([
      'discussion.comment.created',
      'discussion.comment.removed',
    ]);
  });

  it('leaves a comment that is not removed unchanged and emits nothing', async () => {
    const { service, settings, appended, row } = await openCourse({ transactional: true });
    await setSettings(settings, 'c1', { requireReview: true });
    const held = await say(service, 'a1');
    const published = await say(service, 'a1', staff);
    const written = appended.length;

    await service.restore(held, staff);
    await service.restore(published, staff);
    expect(row(held).status).toBe('pending');
    expect(row(published).status).toBe('published');
    expect(appended).toHaveLength(written);
  });

  it('throws for a comment that does not exist', async () => {
    const { service } = await openCourse();
    await expect(service.remove('nope', staff)).rejects.toBeInstanceOf(NotFoundError);
    await expect(service.edit('nope', 'x', learner)).rejects.toBeInstanceOf(NotFoundError);
    await expect(service.restore('nope', staff)).rejects.toBeInstanceOf(NotFoundError);
    await expect(service.approve('nope', staff)).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('reactions', () => {
  async function seeded() {
    const s = await openCourse();
    return { ...s, commentId: await say(s.service, 'a1') };
  }

  it('records one reaction per person', async () => {
    const { service, reactions, commentId } = await seeded();
    await service.setReaction(commentId, 'like', learner);
    expect(reactions).toEqual([{ commentId, orgUserId: learner.id, type: 'like' }]);
  });

  it('replaces rather than accumulates when a reader reacts again', async () => {
    const { service, reactions, commentId } = await seeded();
    await service.setReaction(commentId, 'like', learner);
    await service.setReaction(commentId, 'curious', learner);
    expect(reactions).toEqual([{ commentId, orgUserId: learner.id, type: 'curious' }]);
  });

  it('is a no-op rather than a toggle when the same kind arrives twice', async () => {
    const { service, reactions, commentId } = await seeded();
    await service.setReaction(commentId, 'like', learner);
    await service.setReaction(commentId, 'like', learner);
    expect(reactions).toEqual([{ commentId, orgUserId: learner.id, type: 'like' }]);
  });

  it('clears, leaving everyone else counted', async () => {
    const { service, reactions, commentId } = await seeded();
    await service.setReaction(commentId, 'like', learner);
    await service.setReaction(commentId, 'like', other);
    await service.setReaction(commentId, null, learner);
    expect(reactions).toEqual([{ commentId, orgUserId: other.id, type: 'like' }]);
  });

  it('refuses a new reaction when the course disables reactions', async () => {
    const { service, settings, reactions, commentId } = await seeded();
    await setSettings(settings, 'c1', { reactions: false });
    await expect(service.setReaction(commentId, 'like', learner)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    expect(reactions).toEqual([]);
  });

  it('still lets a reader withdraw one after reactions are switched off', async () => {
    const { service, settings, reactions, commentId } = await seeded();
    await service.setReaction(commentId, 'like', learner);
    await setSettings(settings, 'c1', { reactions: false });
    await service.setReaction(commentId, null, learner);
    expect(reactions).toEqual([]);
  });

  it('refuses when the activity has comments switched off', async () => {
    const { service, activitySettings, commentId } = await seeded();
    setActivityComments(activitySettings, 'a1', 'never');
    await expect(service.setReaction(commentId, 'like', learner)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });

  it('refuses on a removed comment', async () => {
    const { service, commentId } = await seeded();
    await service.remove(commentId, staff);
    await expect(service.setReaction(commentId, 'like', learner)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });
});

describe('flags', () => {
  async function seeded() {
    const s = await openCourse();
    return { ...s, commentId: await say(s.service, 'a1') };
  }

  it('records a flag and emits comment.reported', async () => {
    const { service, appended, flags, commentId } = await seeded();
    const flag = await service.flag(commentId, 'spam', other);
    expect(flag).toMatchObject({ commentId, orgUserId: other.id, reason: 'spam' });
    expect(flags.map((f) => f.id)).toEqual([flag.id]);
    expect(appended.filter((e) => e.type === 'discussion.comment.reported')).toHaveLength(1);
  });

  it('returns the existing flag and emits nothing on a duplicate', async () => {
    const { service, appended, flags, commentId } = await seeded();
    const first = await service.flag(commentId, 'spam', other);
    const second = await service.flag(commentId, 'again', other);
    expect(second).toMatchObject({ id: first.id, reason: 'spam' });
    expect(flags).toHaveLength(1);
    expect(appended.filter((e) => e.type === 'discussion.comment.reported')).toHaveLength(1);
  });

  it('records a new open flag and emits comment.reported when the person flags again after theirs was resolved', async () => {
    const { service, appended, flags, commentId } = await seeded();
    const first = await service.flag(commentId, 'spam', other);
    await service.resolveFlags(commentId, 'dismissed', staff);
    const again = await service.flag(commentId, 'still spam', other);
    expect(again.id).not.toBe(first.id);
    expect(again).toMatchObject({ reason: 'still spam', resolvedAt: null, resolution: null });
    expect(flags.map((f) => [f.id, f.resolution])).toEqual([
      [first.id, 'dismissed'],
      [again.id, null],
    ]);
    expect(appended.filter((e) => e.type === 'discussion.comment.reported')).toHaveLength(2);
  });

  it('refuses a flag on an activity with comments switched off', async () => {
    const { service, activitySettings, commentId } = await seeded();
    setActivityComments(activitySettings, 'a1', 'never');
    await expect(service.flag(commentId, 'spam', other)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('closes every open flag on a comment with the resolution it is given', async () => {
    const { service, flags, commentId } = await seeded();
    await service.flag(commentId, 'spam', other);
    await service.flag(commentId, 'rude', staff);
    await service.resolveFlags(commentId, 'dismissed', staff);
    expect(flags.map((f) => [f.resolution, f.resolvedBy])).toEqual([
      ['dismissed', staff.id],
      ['dismissed', staff.id],
    ]);
    expect(flags.every((f) => f.resolvedAt !== null)).toBe(true);
  });

  it('resolves open flags as removed when the comment is removed', async () => {
    const { service, flags, commentId } = await seeded();
    await service.flag(commentId, 'spam', other);
    await service.remove(commentId, staff);
    expect(flags[0]).toMatchObject({ resolution: 'removed', resolvedBy: staff.id });
  });

  it('emits discussion.comment.flags.resolved when flags are dismissed or the comment is removed', async () => {
    const dismissed = await openCourse({ transactional: true });
    const first = await say(dismissed.service, 'a1');
    await dismissed.service.flag(first, 'spam', other);
    await dismissed.service.resolveFlags(first, 'dismissed', staff);
    await dismissed.service.resolveFlags(first, 'dismissed', staff);
    const removed = await openCourse({ transactional: true });
    const second = await say(removed.service, 'a1');
    await removed.service.flag(second, 'spam', other);
    await removed.service.remove(second, staff);
    const resolved = [...dismissed.appended, ...removed.appended].filter(
      (event) => event.type === 'discussion.comment.flags.resolved',
    );
    expect(resolved.map((event) => [event.data, event.metadata])).toEqual([
      [
        {
          commentId: first,
          activityId: 'a1',
          postId: null,
          communityId: null,
          resolution: 'dismissed',
          resolvedBy: staff.id,
          resolvedAt: expect.any(Date),
        },
        { actorId: staff.id },
      ],
      [
        {
          commentId: second,
          activityId: 'a1',
          postId: null,
          communityId: null,
          resolution: 'removed',
          resolvedBy: staff.id,
          resolvedAt: expect.any(Date),
        },
        { actorId: staff.id },
      ],
    ]);
  });

  it('leaves the flags open when the resolution event cannot be saved', async () => {
    const { service, flags, appended } = await openCourse({
      transactional: true,
      failAppendTypes: ['discussion.comment.flags.resolved'],
    });
    const commentId = await say(service, 'a1');
    await service.flag(commentId, 'spam', other);
    await expect(service.resolveFlags(commentId, 'dismissed', staff)).rejects.toThrow(
      'outbox failed',
    );
    await expect(service.remove(commentId, staff)).rejects.toThrow('outbox failed');
    expect(flags[0]).toMatchObject({ resolvedAt: null, resolution: null });
    expect(appended.some((event) => event.type === 'discussion.comment.flags.resolved')).toBe(
      false,
    );
  });

  it('leaves open flags open when the author removes their own comment', async () => {
    const { service, flags, commentId } = await seeded();
    await service.flag(commentId, 'spam', other);
    await service.remove(commentId, learner);
    expect(flags[0]).toMatchObject({ resolvedAt: null, resolution: null, resolvedBy: null });
  });

  it('refuses to close flags for a learner', async () => {
    const { service, flags, commentId } = await seeded();
    await service.flag(commentId, 'spam', other);
    await expect(service.resolveFlags(commentId, 'dismissed', learner)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    expect(flags[0]?.resolvedAt).toBeNull();
  });
});

describe('comments on a post', () => {
  const post = {
    orgId: 'o1',
    id: 'pst_1',
    communityId: 'cmy_1',
    spaceId: 'spc_1',
    orgUserId: learner.id,
    topicId: null,
    title: 'Hello',
    body: 'Body',
    extra: {},
    coverAssetId: null,
    status: 'published' as const,
    scheduledAt: null,
    publishedAt: new Date('2026-10-21T12:00:00.000Z'),
    removedBy: null,
    pinned: false,
    commentsClosed: null as boolean | null,
    reactionsEnabled: null,
    createdAt: new Date('2026-10-21T12:00:00.000Z'),
    updatedAt: new Date('2026-10-21T12:00:00.000Z'),
  };
  const space = {
    orgId: 'o1',
    id: 'spc_1',
    communityId: 'cmy_1',
    name: 'Announcements',
    description: '',
    seq: 0,
    accessRule: 'all_members' as const,
    capacity: null,
    settings: { comments: true, reactions: true, requireReview: false },
    coverAssetId: null,
    backgroundAssetId: null,
    iconAssetId: null,
    topics: [],
    links: [],
    createdAt: post.createdAt,
    updatedAt: post.updatedAt,
  };

  function postService(
    commentsClosed: boolean | null = null,
    status: PostStatus = 'published',
    hiddenFrom?: string,
  ) {
    const fake = fakeRepo();
    const mentions = mentionStore();
    const { uow, appended } = fakeUow(fake.repo, mentions.repo);
    const { settings } = fakeSettings();
    const gate = fakeAccess();
    const service = new DiscussionServiceImpl({
      repo: discussionRepository(fake.repo, mentions.repo),
      access: gate.access,
      content: fakeContent(fake.activityCourse, new Map(), settings),
      posts: {
        visible: async (postId, actor) => {
          if (actor.id === hiddenFrom) {
            throw new NotFoundError('Post', postId);
          }
          return { post: { ...post, commentsClosed, status }, space };
        },
        find: async () => ({ ...post, commentsClosed, status }),
      },
      spaces: {
        spaceOpenersAmong: async (_orgId, _spaceId, orgUserIds) =>
          orgUserIds.filter((id) => id !== hiddenFrom && id !== 'ou_outside'),
      },
      authors: fakeAuthors(),
      orgUsers: fake.orgUsers,
      uow,
    });
    const comment = (actor: Actor, body = 'hi') =>
      service.postComment({ postId: 'pst_1', parentId: null, body }, actor);
    return { service, appended, mentions, comment, ...fake };
  }

  it('announces a first reaction to a comment on a post with the post’s space', async () => {
    const { service, appended, comment } = postService();
    const id = await comment(learner);
    await service.setReaction(id, '👍', other);
    expect(appended.at(-1)).toMatchObject({
      type: 'discussion.comment.reaction.added',
      data: {
        commentId: id,
        postId: 'pst_1',
        activityId: null,
        spaceId: space.id,
        communityId: 'cmy_1',
        orgUserId: other.id,
        reaction: '👍',
      },
      metadata: { actorId: other.id },
    });
    await service.edit(id, 'edited', learner);
    expect(appended.at(-1)).toMatchObject({
      type: 'discussion.comment.updated',
      data: { body: 'edited', mentionedOrgUserIds: [] },
      metadata: { actorId: learner.id },
    });
  });

  it('mentions the people who can open the post’s space and carries them on creation', async () => {
    const { service, appended, mentions, comment } = postService();
    const id = await comment(learner, '<@ou_other> <@ou_outside> <@ou_other>');
    expect(appended.at(-1)?.data).toMatchObject({ mentionedOrgUserIds: [other.id] });
    expect(mentions.rows.map((row) => row.orgUserId)).toEqual([other.id]);
    await service.edit(id, 'now <@ou_staff>', learner);
    expect(mentions.rows.map((row) => row.orgUserId)).toEqual([staff.id]);
  });

  it('is created published and does not emit comment.published', async () => {
    const { appended, comment, row } = postService();
    const id = await comment(learner);
    expect(row(id)).toMatchObject({
      status: 'published',
      activityId: null,
      postId: 'pst_1',
      communityId: 'cmy_1',
    });
    expect(appended.map((event) => event.type)).toEqual(['discussion.comment.created']);
  });

  it('refuses a comment on a post that is not published', async () => {
    for (const status of ['draft', 'scheduled', 'pending', 'removed'] as const) {
      const { appended, comments, comment } = postService(null, status);
      await expect(comment(learner)).rejects.toBeInstanceOf(ConflictError);
      expect(appended).toHaveLength(0);
      expect(comments).toHaveLength(0);
    }
  });

  it('leaves flags open when the author removes a post comment and resolves them for a moderator', async () => {
    const { service, flags, comment } = postService();
    const mine = await comment(learner, 'mine');
    const theirs = await comment(other, 'theirs');
    await service.flag(mine, 'spam', other);
    await service.flag(theirs, 'spam', learner);
    await service.remove(mine, learner);
    await service.remove(theirs, communityMod);
    expect(flags.find((f) => f.commentId === mine)?.resolvedAt).toBeNull();
    expect(flags.find((f) => f.commentId === theirs)).toMatchObject({
      resolution: 'removed',
      resolvedBy: 'ou_mod',
    });
  });

  it('keeps course comment moderation off comments on posts', async () => {
    const { service, flags, comment, row } = postService();
    const id = await comment(learner);
    await service.flag(id, 'spam', other);
    for (const actor of [moderator, staff]) {
      await expect(service.resolveFlags(id, 'dismissed', actor)).rejects.toBeInstanceOf(
        ForbiddenError,
      );
      await expect(service.remove(id, actor)).rejects.toBeInstanceOf(ForbiddenError);
      await expect(service.restore(id, actor)).rejects.toBeInstanceOf(ForbiddenError);
      await expect(service.approve(id, actor)).rejects.toBeInstanceOf(ForbiddenError);
    }
    expect(flags[0]?.resolvedAt).toBeNull();
    expect(row(id).status).toBe('published');
  });

  it('lets communities:moderate on the post’s community moderate its comments, and nobody else', async () => {
    const { service, flags, comment, row } = postService();
    const elsewhereMod = person({ id: 'ou_mod_2', content: { cmy_2: ['communities:moderate'] } });
    const id = await comment(learner);
    await service.flag(id, 'spam', other);
    for (const actor of [other, elsewhereMod]) {
      await expect(service.resolveFlags(id, 'dismissed', actor)).rejects.toBeInstanceOf(
        ForbiddenError,
      );
      await expect(service.remove(id, actor)).rejects.toBeInstanceOf(ForbiddenError);
    }
    await service.resolveFlags(id, 'dismissed', communityMod);
    expect(flags[0]?.resolution).toBe('dismissed');
    await service.remove(id, communityMod);
    expect(row(id)).toMatchObject({ status: 'removed', removedBy: communityMod.id });
    await expect(service.restore(id, other)).rejects.toBeInstanceOf(ForbiddenError);
    await service.restore(id, admin);
    expect(row(id)).toMatchObject({ status: 'published', removedBy: null });
  });

  it('answers a comment on a post the person cannot open exactly like a missing comment', async () => {
    const { service, comment } = postService(null, 'published', 'ou_out');
    const id = await comment(learner);
    const message = async (run: Promise<unknown>) => {
      const error = await run.catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(NotFoundError);
      return (error as Error).message;
    };
    const expected = await message(service.edit('cmt_missing', 'x', learner));
    for (const run of [
      service.edit(id, 'x', outsider),
      service.remove(id, outsider),
      service.restore(id, outsider),
      service.approve(id, outsider),
      service.setReaction(id, '👍', outsider),
      service.flag(id, 'spam', outsider),
      service.resolveFlags(id, 'dismissed', outsider),
    ]) {
      expect(await message(run)).toBe(expected);
    }
  });

  it('refuses a comment when the post has comments closed', async () => {
    const { comment } = postService(true);
    await expect(comment(learner)).rejects.toThrow('Comments are closed on this post');
  });
});

describe('course access', () => {
  it('lets courses:read on the course open an activity without a grant', async () => {
    const { service, bar } = await openCourse();
    const reader = person({ id: 'ou_reader', content: { c1: ['courses:read'] } });
    const readerElsewhere = person({ id: 'ou_reader_2', content: { c2: ['courses:read'] } });
    bar(reader.id, 'c1');
    bar(readerElsewhere.id, 'c1');
    bar(learner.id, 'c1');
    const posted = await say(service, 'a1', reader);
    await expect(say(service, 'a1', readerElsewhere)).rejects.toBeInstanceOf(NotFoundError);
    await expect(say(service, 'a1', learner)).rejects.toBeInstanceOf(NotFoundError);
    await expect(service.setReaction(posted, '👍', reader)).resolves.toBeUndefined();
    for (const actor of [readerElsewhere, learner]) {
      await expect(service.setReaction(posted, '👍', actor)).rejects.toBeInstanceOf(NotFoundError);
      await expect(service.flag(posted, 'spam', actor)).rejects.toBeInstanceOf(NotFoundError);
    }
  });
});

describe('a learner with a grant', () => {
  it('posts a lesson comment, reading the stored activity in the caller organization', async () => {
    const fake = fakeRepo();
    const { uow } = fakeUow(fake.repo);
    const { settings } = fakeSettings();
    await setSettings(settings, 'c1', { enabled: true });
    const readers: string[] = [];
    const service = new DiscussionServiceImpl({
      repo: discussionRepository(fake.repo, mentionStore().repo),
      access: fakeAccess().access,
      content: {
        async lookupActivity(orgId, activityId) {
          readers.push(orgId);
          return { id: activityId, courseId: 'c1', settings: {} } as never;
        },
        async lessonPublished() {
          return true;
        },
        async getCourseSettings(_orgId, courseId) {
          return (settings.get(courseId) as CourseSettings | undefined) ?? null;
        },
      },
      posts: { visible: async () => null as never, find: async () => null },
      spaces: { spaceOpenersAmong: async () => [] },
      authors: fakeAuthors(),
      orgUsers: fake.orgUsers,
      uow,
    });
    const id = await service.postComment(
      { activityId: 'a1', parentId: null, body: 'Hola' },
      learner,
    );
    expect(fake.row(id)).toMatchObject({ status: 'published', orgUserId: learner.id });
    expect(readers.length).toBeGreaterThan(0);
    expect(readers.every((orgId) => orgId === learner.orgId)).toBe(true);
  });
});

describe('lesson comment moderation is courses:moderate on the comment’s course', () => {
  async function seeded() {
    const s = await openCourse();
    await setSettings(s.settings, 'c2', { enabled: true });
    const c1 = await s.service.postComment(
      { activityId: 'a1', parentId: null, body: 'in basics' },
      learner,
    );
    const c2 = await s.service.postComment(
      { activityId: 'b1', parentId: null, body: 'in grammar' },
      learner,
    );
    return { ...s, c1, c2 };
  }

  it('approves only for a moderator of the course', async () => {
    const { service, settings, row } = await openCourse();
    await setSettings(settings, 'c1', { requireReview: true });
    const c = await say(service, 'a1');
    await expect(service.approve(c, elsewhere)).rejects.toBeInstanceOf(NotFoundError);
    await expect(service.approve(c, other)).rejects.toBeInstanceOf(NotFoundError);
    await expect(service.approve(c, communityMod)).rejects.toBeInstanceOf(NotFoundError);
    expect(row(c).status).toBe('pending');
    await service.approve(c, staff);
    expect(row(c).status).toBe('published');
  });

  it('serves a pending comment only to its author and moderators, so nobody else flags or reacts to it', async () => {
    const { service, settings, flags, reactions, appended } = await openCourse();
    await setSettings(settings, 'c1', { requireReview: true });
    const c = await say(service, 'a1');
    await expect(service.flag(c, 'spam', other)).rejects.toBeInstanceOf(NotFoundError);
    await expect(service.setReaction(c, '👍', other)).rejects.toBeInstanceOf(NotFoundError);
    await expect(service.remove(c, other)).rejects.toBeInstanceOf(NotFoundError);
    expect(flags).toHaveLength(0);
    expect(reactions).toHaveLength(0);
    expect(appended.map((event) => event.type)).toEqual(['discussion.comment.created']);
    await expect(service.setReaction(c, '👍', learner)).resolves.toBeUndefined();
    await expect(service.flag(c, 'spam', staff)).resolves.toMatchObject({ commentId: c });
  });

  it('restores only for a moderator of the course', async () => {
    const { service, c1, row } = await seeded();
    await service.remove(c1, learner);
    await expect(service.restore(c1, elsewhere)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(service.restore(c1, other)).rejects.toBeInstanceOf(ForbiddenError);
    await service.restore(c1, staff);
    expect(row(c1).status).toBe('published');
  });

  it('removes another person’s comment only for a moderator of the course', async () => {
    const { service, c1, c2, row } = await seeded();
    await expect(service.remove(c1, elsewhere)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(service.remove(c1, other)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(service.remove(c2, staff)).rejects.toBeInstanceOf(ForbiddenError);
    await service.remove(c1, staff);
    await service.remove(c2, elsewhere);
    expect([row(c1).removedBy, row(c2).removedBy]).toEqual([staff.id, elsewhere.id]);
  });

  it('resolves flags only for a moderator of the course', async () => {
    const { service, flags, c1 } = await seeded();
    await service.flag(c1, 'spam', other);
    await expect(service.resolveFlags(c1, 'dismissed', elsewhere)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(service.resolveFlags(c1, 'dismissed', other)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    expect(flags[0]?.resolvedAt).toBeNull();
    await service.resolveFlags(c1, 'dismissed', staff);
    expect(flags[0]).toMatchObject({ resolution: 'dismissed', resolvedBy: staff.id });
  });

  it('skips review for a moderator of the course where they post, and only there', async () => {
    const { service, settings, row } = await openCourse();
    await setSettings(settings, 'c1', { requireReview: true });
    await setSettings(settings, 'c2', { enabled: true, requireReview: true });
    const statusOf = async (activityId: string, actor: Actor) =>
      row(await say(service, activityId, actor)).status;
    expect(await statusOf('a1', staff)).toBe('published');
    expect(await statusOf('b1', staff)).toBe('pending');
    expect(await statusOf('a1', elsewhere)).toBe('pending');
    expect(await statusOf('b1', elsewhere)).toBe('published');
    expect(await statusOf('a1', learner)).toBe('pending');
  });
});

describe('comment mentions on an activity', () => {
  const data = (event: NewDiscussionEvent | undefined) =>
    event?.data as { mentionedOrgUserIds?: string[] } | undefined;

  it('keeps the people who can open the course, and carries them when published', async () => {
    const { service, appended, mentions, bar } = await openCourse();
    bar('ou_barred', 'c1');
    await service.postComment(
      {
        activityId: 'a1',
        parentId: null,
        body: 'Thanks <@ou_other>, <@ou_barred> and <@ou_staff>',
      },
      learner,
    );
    expect(data(appended.at(-1))?.mentionedOrgUserIds).toEqual([other.id, staff.id]);
    expect(mentions.rows.map((row) => row.orgUserId)).toEqual([other.id, staff.id]);
  });

  it('carries no one for a pending comment and the mentions at approval', async () => {
    const { service, appended, settings, bar } = await openCourse();
    await setSettings(settings, 'c1', { requireReview: true });
    const c = await service.postComment(
      { activityId: 'a1', parentId: null, body: '<@ou_other> <@ou_late>' },
      learner,
    );
    expect(appended.at(-1)?.type).toBe('discussion.comment.created');
    expect(data(appended.at(-1))?.mentionedOrgUserIds).toEqual([]);
    bar('ou_late', 'c1');
    await service.approve(c, staff);
    expect(appended.at(-1)?.type).toBe('discussion.comment.published');
    expect(data(appended.at(-1))?.mentionedOrgUserIds).toEqual([other.id]);
  });

  it('names the actor on every event of a comment on an activity, the approving moderator included', async () => {
    const { service, appended, settings } = await openCourse();
    await setSettings(settings, 'c1', { requireReview: true });
    const c = await say(service, 'a1');
    expect(appended.at(-1)).toMatchObject({
      type: 'discussion.comment.created',
      metadata: { actorId: learner.id },
    });
    await service.approve(c, staff);
    expect(appended.at(-1)).toMatchObject({
      type: 'discussion.comment.published',
      metadata: { actorId: staff.id },
    });
    await service.edit(c, 'edited', learner);
    expect(appended.at(-1)).toMatchObject({
      type: 'discussion.comment.updated',
      metadata: { actorId: learner.id },
    });
    await service.flag(c, 'spam', other);
    expect(appended.at(-1)).toMatchObject({
      type: 'discussion.comment.reported',
      metadata: { actorId: other.id },
    });
    await service.remove(c, staff);
    expect(appended.at(-1)).toMatchObject({
      type: 'discussion.comment.removed',
      metadata: { actorId: staff.id },
    });
    await service.restore(c, staff);
    expect(appended.at(-1)).toMatchObject({
      type: 'discussion.comment.restored',
      metadata: { actorId: staff.id },
    });
  });
});

describe('comment events', () => {
  const lastOf = (appended: NewDiscussionEvent[], type: string) =>
    appended.filter((event) => event.type === type).at(-1);

  it('announces only a person’s first reaction to a comment on an activity', async () => {
    const { service, appended } = await openCourse();
    const c = await say(service, 'a1');
    await service.setReaction(c, '👍', other);
    await service.setReaction(c, '🎉', other);
    await service.setReaction(c, null, other);
    const added = appended.filter((event) => event.type === 'discussion.comment.reaction.added');
    expect(added).toHaveLength(1);
    expect(added[0]?.data).toEqual({
      commentId: c,
      postId: null,
      activityId: 'a1',
      spaceId: null,
      communityId: null,
      orgUserId: other.id,
      reaction: '👍',
    });
  });

  it('announces an edit, carrying the newly mentioned only while published', async () => {
    const { service, appended, settings } = await openCourse();
    const c = await service.postComment(
      { activityId: 'a1', parentId: null, body: 'hi <@ou_other>' },
      learner,
    );
    await service.edit(c, 'hi <@ou_other> <@ou_staff>', learner);
    expect(lastOf(appended, 'discussion.comment.updated')?.data).toMatchObject({
      id: c,
      body: 'hi <@ou_other> <@ou_staff>',
      mentionedOrgUserIds: [staff.id],
    });
    await setSettings(settings, 'c1', { requireReview: true });
    const held = await say(service, 'a1');
    await service.edit(held, 'held <@ou_other>', learner);
    expect(lastOf(appended, 'discussion.comment.updated')?.data).toMatchObject({
      id: held,
      mentionedOrgUserIds: [],
    });
    await service.approve(held, staff);
    expect(lastOf(appended, 'discussion.comment.published')?.data).toMatchObject({
      mentionedOrgUserIds: [other.id],
    });
  });
});
