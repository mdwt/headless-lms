import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from 'vitest';
import { ProgressServiceImpl } from './service.js';
import type { CourseReader, ProgressRepository, ProgressUnitOfWork } from './ports.js';
import type { ProgressMedia, ProgressRecord } from './model.js';
import type { NewProgressEvent, ProgressCompleted, ProgressStarted } from './events.js';
import type { Activity, Module } from '../content/index.js';
import type { ProgressReportItem } from './types.js';
import { NotFoundError } from '../shared/errors.js';
import { actorWith } from '../organizations/index.js';
import type { Actor } from '../shared/actor.js';
import type { JsonValue } from '../types/index.js';
import type { NewDomainEvent, Scheduler } from '../shared/ports.js';
import { createCapturingLogger } from '../shared/logger.js';

const learner: Actor = actorWith({ id: 's1', orgId: 'org-1' });
const SYSTEM: Actor = actorWith({ id: 'system', orgId: 'org-1', owner: true });

function fakeRepo() {
  const records: ProgressRecord[] = [];
  const media = new Map<string, ProgressMedia>();
  const repo: ProgressRepository = {
    async insert(_orgId, record) {
      records.push(record);
      return record;
    },
    async findByTarget(orgId, target) {
      return (
        records.find(
          (r) =>
            r.orgId === orgId &&
            r.orgUserId === target.orgUserId &&
            r.targetType === target.targetType &&
            r.targetId === target.targetId,
        ) ?? null
      );
    },
    async findByTargets(orgId, orgUserId, targetIds) {
      return records.filter(
        (r) => r.orgId === orgId && r.orgUserId === orgUserId && targetIds.includes(r.targetId),
      );
    },
    async update(orgId, id, patch) {
      const record = records.find((r) => r.orgId === orgId && r.id === id);
      if (!record) {
        return null;
      }
      Object.assign(record, patch);
      return record;
    },
    async findById(orgId, id) {
      return records.find((r) => r.orgId === orgId && r.id === id) ?? null;
    },
    async readMedia(_orgId, id) {
      return structuredClone(media.get(id) ?? {});
    },
    async saveMedia(_orgId, id, next) {
      media.set(id, structuredClone(next));
    },
  };
  return { repo, records };
}

function fakeUow(repo: ProgressRepository) {
  const appended: NewProgressEvent[] = [];
  let last: Promise<unknown> = Promise.resolve();
  const uow: ProgressUnitOfWork = {
    run: (fn) => {
      const turn = last.then(() =>
        fn({
          progress: repo,
          outbox: {
            append: async (events) => {
              appended.push(...(events as unknown as NewProgressEvent[]));
            },
          },
        }),
      );
      last = turn.catch(() => {});
      return turn;
    },
  };
  return { uow, appended };
}

const AT = new Date('2026-01-01T00:00:00Z');

function module(id: string, seq: number, title: string): Module {
  return { orgId: 'org-1', id, courseId: 'c1', title, seq, createdAt: AT, updatedAt: AT };
}

function activity(id: string, moduleId: string, seq: number, settings: unknown = {}): Activity {
  return {
    orgId: 'org-1',
    id,
    moduleId,
    courseId: 'c1',
    seq,
    settings: settings as Activity['settings'],
    createdAt: AT,
    updatedAt: AT,
  };
}

/** One course, two modules: m1 = [a1 (manual), a2 (manual)], m2 = [a3 (manual)]. */
function structure(overrides?: { a1Settings?: unknown }): {
  modules: Module[];
  activities: Activity[];
} {
  return {
    modules: [module('m1', 0, 'Module 1'), module('m2', 1, 'Module 2')],
    activities: [
      activity('a1', 'm1', 0, overrides?.a1Settings ?? {}),
      activity('a2', 'm1', 1),
      activity('a3', 'm2', 0),
    ],
  };
}

function fakeContent(
  modules: Module[],
  activities: Activity[],
  courseStatus: 'published' | 'draft' = 'published',
): CourseReader {
  return {
    findActivityCourseStructure: vi.fn(async (id: string, actor: Actor) => {
      expect(actor).toBe(SYSTEM);
      const published = activities.filter(
        (a) => (a.settings as { published?: boolean } | null)?.published !== false,
      );
      const reported = published.find((a) => a.id === id);
      if (!reported) {
        return null;
      }
      return {
        courseId: 'c1',
        courseStatus,
        completion: (reported.settings as { completion?: JsonValue } | null)?.completion ?? null,
        modules: modules.map((m) => ({
          id: m.id,
          activityIds: published.filter((a) => a.moduleId === m.id).map((a) => a.id),
        })),
      };
    }),
  };
}

function makeService(
  structure: { modules: Module[]; activities: Activity[] },
  opts: { hasAccess?: boolean; courseStatus?: 'published' | 'draft' } = {},
) {
  const { repo, records } = fakeRepo();
  const { uow, appended } = fakeUow(repo);
  const at = vi.fn<Scheduler['at']>(async () => {});
  const { logger, entries } = createCapturingLogger();
  const svc = new ProgressServiceImpl({
    content: fakeContent(structure.modules, structure.activities, opts.courseStatus),
    access: { hasAccess: async () => opts.hasAccess ?? true },
    system: { systemActor: () => SYSTEM },
    uow,
    scheduler: { at },
    logger,
  });
  return {
    svc,
    repo,
    records,
    appended: appended as NewDomainEvent<ProgressStarted | ProgressCompleted>[],
    at,
    entries,
  };
}

const input = (activityId: string, reports: ProgressReportItem[]) => ({
  activityId,
  reports,
});

beforeAll(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-07-23T10:00:00Z'));
});
afterAll(() => {
  vi.useRealTimers();
});

describe('ProgressService.report', () => {
  it('bare report creates the record and emits progress.started once', async () => {
    const { svc, records, appended } = makeService(structure());
    const first = await svc.report(input('a1', []), learner);
    const second = await svc.report(input('a1', []), learner);
    expect(first.id).toBe(second.id);
    expect(records).toHaveLength(1);
    expect(records[0]?.startedAt).toEqual(new Date('2026-07-23T10:00:00.000Z'));
    expect(appended).toHaveLength(1);
    expect(appended[0]).toMatchObject({ type: 'progress.record.started', orgId: 'org-1' });
    expect(appended[0]).not.toHaveProperty('courseId');
  });

  it('payload items store per-subject state without completing', async () => {
    const { svc, appended } = makeService(structure());
    const record = await svc.report(
      input('a1', [
        { asset: 'ast_v1', seconds: 612 },
        { asset: 'ast_q1', answers: { q1: 'b' }, score: 0.8 },
        { page: 3 },
      ]),
      learner,
    );
    expect(record.position).toEqual({
      ast_v1: { seconds: 612 },
      ast_q1: { answers: { q1: 'b' }, score: 0.8 },
      self: { page: 3 },
    });
    expect(record.completedAt).toBeNull();
    expect(appended.filter((e) => e.type === 'progress.record.completed')).toHaveLength(0);
  });

  it('a later report replaces its subject and preserves the others', async () => {
    const { svc } = makeService(structure());
    await svc.report(input('a1', [{ asset: 'ast_v1', seconds: 10 }]), learner);
    const record = await svc.report(input('a1', [{ asset: 'ast_v2', seconds: 99 }]), learner);
    expect(record.position).toEqual({ ast_v1: { seconds: 10 }, ast_v2: { seconds: 99 } });
  });

  it('a batch can carry state and the claim together', async () => {
    const { svc } = makeService(structure());
    const record = await svc.report(
      input('a1', [{ asset: 'ast_v1', seconds: 612 }, { completed: true }]),
      learner,
    );
    expect(record.completedAt).toEqual(new Date('2026-07-23T10:00:00.000Z'));
    expect(record.position).toEqual({ ast_v1: { seconds: 612 } });
  });

  it('completed claim on a rule-less activity completes it and emits progress.completed', async () => {
    const { svc, appended } = makeService(structure());
    const record = await svc.report(input('a1', [{ completed: true }]), learner);
    expect(record.completedAt).toEqual(new Date('2026-07-23T10:00:00.000Z'));
    const completed = appended.filter((e) => e.type === 'progress.record.completed');
    expect(completed).toHaveLength(1);
    expect(completed[0]?.data.targetId).toBe('a1');
  });

  it('completed claim with an unmet rule records nothing', async () => {
    const { svc, appended } = makeService(
      structure({ a1Settings: { completion: { rule: 'watch-percent', percent: 80 } } }),
    );
    const record = await svc.report(input('a1', [{ completed: true }]), learner);
    expect(record.completedAt).toBeNull();
    expect(appended.filter((e) => e.type === 'progress.record.completed')).toHaveLength(0);
  });

  it('re-claiming a completed activity changes nothing and emits nothing', async () => {
    const { svc, appended } = makeService(structure());
    await svc.report(input('a1', [{ completed: true }]), learner);
    const before = appended.length;
    await svc.report(input('a1', [{ completed: true }]), learner);
    expect(appended).toHaveLength(before);
  });

  it('state reported after completion still merges; completion stays untouched', async () => {
    const { svc, appended } = makeService(structure());
    await svc.report(
      input('a1', [{ asset: 'ast_v1', seconds: 10, furthest: 0, watched: 0 }, { completed: true }]),
      learner,
    );
    const before = appended.length;
    const record = await svc.report(
      input('a1', [{ asset: 'ast_v1', seconds: 198.7, furthest: 198.7, watched: 10.9 }]),
      learner,
    );
    expect(record.position).toEqual({
      ast_v1: { seconds: 198.7, furthest: 198.7, watched: 10.9 },
    });
    expect(record.completedAt).toEqual(new Date('2026-07-23T10:00:00.000Z'));
    expect(appended).toHaveLength(before);
  });

  it('last activity of a module completes the module; last module completes the course', async () => {
    const { svc, records, appended } = makeService(structure());
    await svc.report(input('a1', [{ completed: true }]), learner);
    await svc.report(input('a2', [{ completed: true }]), learner);
    // m1 done, course not (a3 open)
    expect(
      records.find((r) => r.targetType === 'module' && r.targetId === 'm1')?.completedAt,
    ).toEqual(new Date('2026-07-23T10:00:00.000Z'));
    expect(records.find((r) => r.targetType === 'course')).toBeUndefined();
    await svc.report(input('a3', [{ completed: true }]), learner);
    expect(
      records.find((r) => r.targetType === 'module' && r.targetId === 'm2')?.completedAt,
    ).toBeTruthy();
    expect(
      records.find((r) => r.targetType === 'course' && r.targetId === 'c1')?.completedAt,
    ).toBeTruthy();
    const completedTargets = appended
      .filter((e) => e.type === 'progress.record.completed')
      .map((e) => e.data.targetType);
    // a1, a2+m1, a3+m2+course
    expect(completedTargets).toEqual([
      'activity',
      'activity',
      'module',
      'activity',
      'module',
      'course',
    ]);
  });

  it('draft activities (published: false) are excluded from the denominator', async () => {
    const s = structure();
    (s.activities[1]! as { settings: unknown }).settings = { published: false };
    const { svc, records } = makeService(s);
    await svc.report(input('a1', [{ completed: true }]), learner);
    expect(
      records.find((r) => r.targetType === 'module' && r.targetId === 'm1')?.completedAt,
    ).toBeTruthy();
  });

  it('rejects a report for an activity not in the course', async () => {
    const { svc } = makeService(structure());
    await expect(svc.report(input('nope', []), learner)).rejects.toBeInstanceOf(NotFoundError);
  });

  it('rejects a report for a draft activity (published: false)', async () => {
    const { svc } = makeService(structure({ a1Settings: { published: false } }));
    await expect(svc.report(input('a1', []), learner)).rejects.toBeInstanceOf(NotFoundError);
  });

  it('rejects a report from a student without access to the course', async () => {
    const { svc, records } = makeService(structure(), { hasAccess: false });
    await expect(svc.report(input('a1', [{ completed: true }]), learner)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect(records).toHaveLength(0);
  });

  it('rejects a report for an activity in an unpublished course', async () => {
    const { svc } = makeService(structure(), { courseStatus: 'draft' });
    await expect(svc.report(input('a1', []), learner)).rejects.toBeInstanceOf(NotFoundError);
  });

  it('records the report against the actor', async () => {
    const { svc } = makeService(structure());
    const record = await svc.report(input('a1', []), learner);
    expect(record.orgUserId).toBe('s1');
  });

  it('takes a report without a grant from a holder of courses:read on that course', async () => {
    const reader = actorWith({ id: 's2', orgId: 'org-1', content: { c1: ['courses:read'] } });
    const other = actorWith({ id: 's3', orgId: 'org-1', content: { c2: ['courses:read'] } });
    const { svc } = makeService(structure(), { hasAccess: false, courseStatus: 'draft' });
    await expect(svc.report(input('a1', []), reader)).resolves.toMatchObject({ orgUserId: 's2' });
    await expect(svc.report(input('a1', []), other)).rejects.toBeInstanceOf(NotFoundError);
  });

  it('completed claim on an explicit manual rule completes it', async () => {
    const { svc, appended } = makeService(
      structure({ a1Settings: { completion: { rule: 'manual' } } }),
    );
    const record = await svc.report(input('a1', [{ completed: true }]), learner);
    expect(record.completedAt).toEqual(new Date('2026-07-23T10:00:00.000Z'));
    expect(appended.filter((e) => e.type === 'progress.record.completed')).toHaveLength(1);
  });
});

describe('video playback events', () => {
  const START = new Date('2026-07-23T10:00:00Z').getTime();
  const FLUSH = 'progress.video.flush';

  beforeEach(() => {
    vi.setSystemTime(START);
  });
  afterAll(() => {
    vi.setSystemTime(START);
  });

  const video = (watched: number, more: Partial<ProgressReportItem> = {}): ProgressReportItem => ({
    asset: 'ast_v1',
    seconds: watched,
    furthest: watched,
    watched,
    duration: 780,
    ...more,
  });

  function setup() {
    const made = makeService(structure());
    const report = (...items: ProgressReportItem[]) => made.svc.report(input('a1', items), learner);
    const appended = made.appended as NewProgressEvent[];
    const videoEvents = () => appended.filter((e) => e.type.startsWith('progress.video.'));
    const ofType = (type: NewProgressEvent['type']) => appended.filter((e) => e.type === type);
    const added = () =>
      videoEvents().reduce((sum, e) => sum + (e.data as { addedSeconds: number }).addedSeconds, 0);
    const flushInput = () => ({
      orgId: 'org-1',
      recordId: made.records[0]!.id,
      assetId: 'ast_v1',
      courseId: 'c1',
    });
    const flush = () => made.svc.flushVideo(flushInput());
    const runScheduled = (call: number) =>
      made.svc.flushVideo(
        made.at.mock.calls[call]![3] as Parameters<typeof made.svc.flushVideo>[0],
      );
    const media = () => made.repo.readMedia('org-1', made.records[0]!.id);
    const due = new Map<string, { runAt: number; payload: JsonValue }>();
    const keepTimers = () =>
      made.at.mockImplementation(async (_job, runAt, key, payload) => {
        due.set(key, { runAt: runAt.getTime(), payload });
      });
    const runDue = async () => {
      for (const [key, timer] of due) {
        if (timer.runAt <= Date.now()) {
          due.delete(key);
          await made.svc.flushVideo(timer.payload as Parameters<typeof made.svc.flushVideo>[0]);
        }
      }
    };
    return {
      ...made,
      report,
      videoEvents,
      ofType,
      added,
      flushInput,
      flush,
      runScheduled,
      media,
      due,
      keepTimers,
      runDue,
    };
  }

  it('the first video report emits started with nothing added', async () => {
    const { report, videoEvents } = setup();
    await report(video(12, { seconds: 14, furthest: 13 }));
    expect(videoEvents()).toEqual([
      {
        type: 'progress.video.started',
        version: 1,
        orgId: 'org-1',
        data: {
          orgId: 'org-1',
          orgUserId: 's1',
          activityId: 'a1',
          courseId: 'c1',
          assetId: 'ast_v1',
          seconds: 14,
          furthest: 13,
          watchedSeconds: 12,
          addedSeconds: 0,
          duration: 780,
        },
      },
    ]);
    await report(video(20));
    expect(videoEvents()).toHaveLength(1);
  });

  it('a report that raises watched schedules a flush one minute later', async () => {
    const { report, at, records, flushInput } = setup();
    await report(video(0));
    expect(at).not.toHaveBeenCalled();
    await report(video(10));
    expect(at.mock.calls).toEqual([
      [
        FLUSH,
        new Date(START + 60_000),
        `${records[0]!.id}:ast_v1:${START + 60_000}`,
        { ...flushInput(), dueAt: new Date(START + 60_000).toISOString() },
      ],
    ]);
  });

  it('reports within the minute schedule nothing more', async () => {
    const { report, at } = setup();
    await report(video(10));
    for (let n = 2; n <= 6; n++) {
      vi.setSystemTime(START + (n - 1) * 10_000);
      await report(video(n * 10));
    }
    expect(at).toHaveBeenCalledTimes(1);
  });

  it('the flush emits watched with the seconds since the last event', async () => {
    const { report, flush, ofType, media } = setup();
    await report(video(20));
    await report(video(45));
    vi.setSystemTime(START + 60_000);
    await flush();
    expect(ofType('progress.video.watched')).toEqual([
      {
        type: 'progress.video.watched',
        version: 1,
        orgId: 'org-1',
        data: {
          orgId: 'org-1',
          orgUserId: 's1',
          activityId: 'a1',
          courseId: 'c1',
          assetId: 'ast_v1',
          seconds: 45,
          furthest: 45,
          watchedSeconds: 45,
          addedSeconds: 45,
          duration: 780,
        },
      },
    ]);
    expect(await media()).toEqual({
      ast_v1: { highestWatched: 45, emittedWatched: 45, flushDueAt: null, finished: false },
    });
  });

  it('the last seconds are flushed a minute after the learner leaves', async () => {
    const { report, svc, at, ofType } = setup();
    await report(video(45));
    const [, runAt, , payload] = at.mock.calls[0]!;
    vi.setSystemTime(runAt);
    await svc.flushVideo(payload as Parameters<typeof svc.flushVideo>[0]);
    expect(ofType('progress.video.watched').map((e) => e.data)).toEqual([
      expect.objectContaining({ addedSeconds: 45, watchedSeconds: 45 }),
    ]);
    expect(at).toHaveBeenCalledTimes(1);
  });

  it.each(['before', 'after'])(
    'one watched event a minute while reports keep coming, the flush run %s the report',
    async (order) => {
      const { report, ofType, added, due, keepTimers, runDue } = setup();
      keepTimers();
      await report(video(0));
      for (let seconds = 10; seconds <= 180; seconds += 10) {
        vi.setSystemTime(START + seconds * 1000);
        if (order === 'before') {
          await runDue();
        }
        await report(video(seconds));
        if (order === 'after') {
          await runDue();
        }
      }
      vi.setSystemTime(START + 250_000);
      await runDue();
      expect(ofType('progress.video.watched')).toHaveLength(3);
      expect(added()).toBe(180);
      expect(due.size).toBe(0);
    },
  );

  it('a flush with nothing new emits nothing', async () => {
    const { report, flush, ofType } = setup();
    await report(video(45));
    await flush();
    await flush();
    expect(ofType('progress.video.watched')).toHaveLength(1);
  });

  it('a lower total from a second device emits nothing', async () => {
    const { report, flush, videoEvents, at, media } = setup();
    await report(video(45));
    await flush();
    const before = videoEvents().length;
    await report(video(30));
    await flush();
    expect(videoEvents()).toHaveLength(before);
    expect(at).toHaveBeenCalledTimes(1);
    expect((await media()).ast_v1).toMatchObject({ emittedWatched: 45 });
    await report(video(30, { furthest: 779 }));
    expect(videoEvents().at(-1)).toMatchObject({
      type: 'progress.video.finished',
      data: { addedSeconds: 0, watchedSeconds: 45 },
    });
    expect((await media()).ast_v1).toMatchObject({ emittedWatched: 45 });
  });

  it('finished is emitted with the report, once', async () => {
    const { report, flush, ofType, media } = setup();
    await report(video(45));
    await flush();
    await report(video(700, { furthest: 777.9 }));
    expect(ofType('progress.video.finished')).toHaveLength(0);
    await report(video(701, { seconds: 778.5, furthest: 778.5 }));
    expect(ofType('progress.video.finished').map((e) => e.data)).toEqual([
      {
        orgId: 'org-1',
        orgUserId: 's1',
        activityId: 'a1',
        courseId: 'c1',
        assetId: 'ast_v1',
        seconds: 778.5,
        furthest: 778.5,
        watchedSeconds: 701,
        addedSeconds: 656,
        duration: 780,
      },
    ]);
    expect((await media()).ast_v1).toMatchObject({ emittedWatched: 701, finished: true });
    await report(video(703, { furthest: 780 }));
    expect(ofType('progress.video.finished')).toHaveLength(1);
    await flush();
    expect(ofType('progress.video.watched').map((e) => e.data)).toEqual([
      expect.objectContaining({ addedSeconds: 45 }),
      expect.objectContaining({ addedSeconds: 2, watchedSeconds: 703 }),
    ]);
  });

  it('a video with no known duration is never finished', async () => {
    const { report, videoEvents } = setup();
    await report(video(0, { duration: null }));
    await report(video(780, { duration: null }));
    await report({ asset: 'ast_v1', seconds: 9000, furthest: 9000, watched: 9000 });
    expect(videoEvents().map((e) => [e.type, (e.data as { duration: unknown }).duration])).toEqual([
      ['progress.video.started', null],
    ]);
  });

  it.each<[string, ProgressReportItem]>([
    ['a claim', { completed: true }],
    ['a string for seconds', video(10, { seconds: '10' })],
    ['a negative number', video(10, { watched: -1 })],
    ['a number missing', { asset: 'ast_v1', seconds: 10, furthest: 10 }],
    ['no asset', { seconds: 10, furthest: 10, watched: 10, duration: 780 }],
    ['an empty asset', video(10, { asset: '' })],
  ])('a report item that is not a video emits nothing: %s', async (_name, item) => {
    const { report, videoEvents, at, media } = setup();
    await report(item);
    expect(videoEvents()).toEqual([]);
    expect(at).not.toHaveBeenCalled();
    expect(await media()).toEqual({});
  });

  it('a duration that is not a number of seconds counts as not known', async () => {
    const { report, videoEvents } = setup();
    await report(video(10, { duration: 'long' }), video(10, { asset: 'ast_v2', duration: -1 }));
    expect(videoEvents()).toMatchObject([
      { type: 'progress.video.started', data: { assetId: 'ast_v1', duration: null } },
      { type: 'progress.video.started', data: { assetId: 'ast_v2', duration: null } },
    ]);
  });

  it('an asset named like an object property is a video like any other', async () => {
    const { report, videoEvents } = setup();
    await report(video(10, { asset: 'constructor' }), video(10, { asset: '__proto__' }));
    await report(video(20, { asset: 'constructor' }), video(20, { asset: '__proto__' }));
    expect(videoEvents()).toMatchObject([
      { type: 'progress.video.started', data: { assetId: 'constructor' } },
      { type: 'progress.video.started', data: { assetId: '__proto__' } },
    ]);
  });

  it('a report cannot write media', async () => {
    const { report, media } = setup();
    const forged = { ast_v1: { emittedWatched: 999, flushDueAt: null, finished: true } };
    const record = await report(video(10, { media: forged, emittedWatched: 999 }));
    expect(await media()).toEqual({
      ast_v1: {
        highestWatched: 10,
        emittedWatched: 0,
        flushDueAt: new Date(START + 60_000).toISOString(),
        finished: false,
      },
    });
    expect(record.position).toEqual({
      ast_v1: {
        seconds: 10,
        furthest: 10,
        watched: 10,
        duration: 780,
        media: forged,
        emittedWatched: 999,
      },
    });
    expect(record).not.toHaveProperty('media');
  });

  it('a flush whose scheduling failed is scheduled again by the next report after its time passed', async () => {
    const { report, at, entries } = setup();
    at.mockRejectedValueOnce(new Error('hatchet down'));
    const record = await report(video(10));
    expect(record.position).toMatchObject({ ast_v1: { watched: 10 } });
    expect(entries).toContainEqual(
      expect.objectContaining({
        level: 'error',
        msg: 'video flush not scheduled',
        meta: expect.objectContaining({ recordId: record.id, assetId: 'ast_v1' }),
      }),
    );
    vi.setSystemTime(START + 30_000);
    await report(video(40));
    expect(at).toHaveBeenCalledTimes(1);
    vi.setSystemTime(START + 61_000);
    await report(video(71));
    expect(at).toHaveBeenCalledTimes(2);
    expect(at.mock.calls[1]![1]).toEqual(new Date(START + 121_000));
  });

  it.each(['flush first', 'report first'])(
    'a flush and a finishing report at the same moment add each second once: %s',
    async (order) => {
      const { report, flush, ofType, added } = setup();
      await report(video(700));
      const finishing = () => report(video(778.5));
      await Promise.all(order === 'flush first' ? [flush(), finishing()] : [finishing(), flush()]);
      expect(added()).toBe(778.5);
      expect(ofType('progress.video.finished')).toHaveLength(1);
    },
  );

  it('a flush of a record or a video that is gone is a success', async () => {
    const { report, svc, flushInput, videoEvents } = setup();
    await report(video(45));
    const before = videoEvents().length;
    await svc.flushVideo({ ...flushInput(), recordId: 'prg_gone' });
    await svc.flushVideo({ ...flushInput(), assetId: 'ast_gone' });
    await svc.flushVideo({ ...flushInput(), orgId: 'org-2' });
    expect(videoEvents()).toHaveLength(before);
  });

  it('a lower total from a second device before the flush loses no second', async () => {
    const { report, flush, ofType, added } = setup();
    await report(video(45));
    await report(video(30, { seconds: 31 }));
    await flush();
    expect(ofType('progress.video.watched').map((e) => e.data)).toEqual([
      expect.objectContaining({ addedSeconds: 45, watchedSeconds: 45, seconds: 31 }),
    ]);
    expect(added()).toBe(45);
  });

  it('two devices taking turns add up to the highest total, the higher one stopping first', async () => {
    const { report, added, due, keepTimers, runDue } = setup();
    keepTimers();
    let highest = 0;
    for (let turn = 1; turn <= 120; turn++) {
      vi.setSystemTime(START + turn * 10_100);
      await runDue();
      if (turn <= 78) {
        highest = Math.round(turn * 101) / 10;
        await report(video(highest, { duration: 7800 }));
      }
      vi.setSystemTime(START + turn * 10_100 + 5_000);
      await runDue();
      await report(video(Math.round(turn * 50) / 10, { duration: 7800 }));
    }
    vi.setSystemTime(START + 2_000_000);
    await runDue();
    expect(highest).toBe(787.8);
    expect(added()).toBeCloseTo(highest, 6);
    expect(due.size).toBe(0);
  });

  it('a finishing report below the highest total adds up to the highest', async () => {
    const { report, videoEvents, added } = setup();
    await report(video(45));
    await report(video(30, { furthest: 779 }));
    expect(videoEvents().at(-1)).toMatchObject({
      type: 'progress.video.finished',
      data: { addedSeconds: 45, watchedSeconds: 45, furthest: 779 },
    });
    expect(added()).toBe(45);
  });

  it('a lower report schedules a lost flush of a higher total again', async () => {
    const { report, at, added, flush } = setup();
    await report(video(45));
    vi.setSystemTime(START + 61_000);
    await report(video(30));
    expect(at).toHaveBeenCalledTimes(2);
    await flush();
    expect(added()).toBe(45);
  });

  it('an entry stored without a highest total is read as its emitted total', async () => {
    const { report, repo, records, flush, ofType, media } = setup();
    await report({ page: 1 });
    await repo.saveMedia('org-1', records[0]!.id, {
      ast_v1: { emittedWatched: 45, flushDueAt: null, finished: false },
    });
    await report(video(30));
    await flush();
    expect(ofType('progress.video.watched')).toEqual([]);
    await report(video(60));
    await flush();
    expect(ofType('progress.video.watched').map((e) => e.data)).toEqual([
      expect.objectContaining({ addedSeconds: 15, watchedSeconds: 60 }),
    ]);
    expect((await media()).ast_v1).toMatchObject({ highestWatched: 60, emittedWatched: 60 });
  });

  async function withStoredPosition(position: JsonValue) {
    const made = setup();
    await made.report();
    made.records[0]!.position = position;
    return made;
  }

  it('time watched before the first event is never added', async () => {
    const { report, flush, videoEvents } = await withStoredPosition({
      ast_v1: { seconds: 3600, furthest: 3600, watched: 3600, duration: 7800 },
      ast_v2: { seconds: 5, furthest: 5, watched: 5, duration: 60 },
    });
    await report(video(3610, { duration: 7800 }));
    await flush();
    expect(videoEvents()).toMatchObject([
      { type: 'progress.video.started', data: { addedSeconds: 0, watchedSeconds: 3610 } },
      { type: 'progress.video.watched', data: { addedSeconds: 10, watchedSeconds: 3610 } },
    ]);
  });

  it('a first report that finishes a video adds only what was watched after the stored total', async () => {
    const { report, videoEvents } = await withStoredPosition({ ast_v1: { watched: 700 } });
    await report(video(779));
    expect(videoEvents()).toMatchObject([
      { type: 'progress.video.started', data: { addedSeconds: 0, watchedSeconds: 779 } },
      { type: 'progress.video.finished', data: { addedSeconds: 79, watchedSeconds: 779 } },
    ]);
  });

  it('a first report below the stored total shows the stored one and adds nothing', async () => {
    const { report, at, flush, videoEvents, media } = await withStoredPosition({
      ast_v1: { seconds: 3600, furthest: 3600, watched: 3600, duration: 7800 },
    });
    await report(video(1200, { duration: 7800 }));
    await flush();
    expect(videoEvents()).toMatchObject([
      { type: 'progress.video.started', data: { addedSeconds: 0, watchedSeconds: 3600 } },
    ]);
    expect(at).not.toHaveBeenCalled();
    expect((await media()).ast_v1).toMatchObject({ highestWatched: 3600, emittedWatched: 3600 });
  });

  it('a report that changes nothing kept writes no media', async () => {
    const { report, repo, flush } = setup();
    await report(video(45));
    vi.setSystemTime(START + 60_000);
    await flush();
    const saveMedia = vi.spyOn(repo, 'saveMedia');
    await report(video(45));
    await report(video(30));
    await flush();
    expect(saveMedia).not.toHaveBeenCalled();
  });

  it.each(['with', 'without'])(
    'a late flush keeps the time of a newer one, %s a due time in its payload',
    async (payload) => {
      const { report, at, flush, runScheduled, media, added } = setup();
      const run = (call: number) => (payload === 'with' ? runScheduled(call) : flush());
      await report(video(45));
      vi.setSystemTime(START + 61_000);
      await report(video(106));
      vi.setSystemTime(START + 63_000);
      await run(0);
      expect(added()).toBe(106);
      expect((await media()).ast_v1).toMatchObject({
        flushDueAt: new Date(START + 121_000).toISOString(),
      });
      vi.setSystemTime(START + 71_000);
      await report(video(116));
      expect(at).toHaveBeenCalledTimes(2);
      vi.setSystemTime(START + 121_000);
      await run(1);
      expect(added()).toBe(116);
      expect((await media()).ast_v1).toMatchObject({ flushDueAt: null });
    },
  );

  function movingScheduler(made: ReturnType<typeof setup>) {
    const runs: { key: string; runAt: number; armedFor?: number; payload: JsonValue }[] = [];
    made.at.mockImplementation(async (_job, runAt, key, payload) => {
      const waiting = runs.find((run) => run.key === key);
      if (waiting) {
        waiting.runAt = runAt.getTime();
        return;
      }
      runs.push({ key, runAt: runAt.getTime(), payload });
    });
    const arm = () => {
      for (const run of runs) {
        if (run.runAt <= Date.now() + 5_000) {
          run.armedFor = run.runAt;
        }
      }
    };
    const fireDue = async () => {
      for (const run of [...runs]) {
        if ((run.armedFor ?? run.runAt) <= Date.now()) {
          runs.splice(runs.indexOf(run), 1);
          await made.svc.flushVideo(run.payload as Parameters<typeof made.svc.flushVideo>[0]);
        }
      }
    };
    return { runs, arm, fireDue };
  }

  it('a run about to fire when a newer flush is scheduled leaves no second unemitted', async () => {
    const made = setup();
    const { report, added, media } = made;
    const { runs, arm, fireDue } = movingScheduler(made);
    await report(video(45));
    vi.setSystemTime(START + 56_000);
    arm();
    vi.setSystemTime(START + 60_300);
    await report(video(105));
    vi.setSystemTime(START + 60_400);
    await fireDue();
    expect(added()).toBe(105);
    for (let seconds = 70; seconds <= 110; seconds += 10) {
      vi.setSystemTime(START + seconds * 1000);
      await report(video(seconds + 45));
    }
    vi.setSystemTime(START + 200_000);
    await fireDue();
    expect(added()).toBe(155);
    expect(runs).toEqual([]);
    expect((await media()).ast_v1).toMatchObject({ emittedWatched: 155, flushDueAt: null });
  });

  it('a late run and the run of a newer due time both fire and emit each second once', async () => {
    const made = setup();
    const { report, ofType, media } = made;
    const { runs, fireDue } = movingScheduler(made);
    await report(video(45));
    vi.setSystemTime(START + 61_000);
    await report(video(106));
    expect(runs).toHaveLength(2);
    vi.setSystemTime(START + 63_000);
    await fireDue();
    vi.setSystemTime(START + 71_000);
    await report(video(116));
    expect(runs).toHaveLength(1);
    vi.setSystemTime(START + 121_000);
    await fireDue();
    expect(ofType('progress.video.watched').map((e) => e.data)).toEqual([
      expect.objectContaining({ addedSeconds: 106 }),
      expect.objectContaining({ addedSeconds: 10 }),
    ]);
    expect(runs).toEqual([]);
    expect((await media()).ast_v1).toMatchObject({ flushDueAt: null });
  });

  it('what rounding leaves out is carried into the next event', async () => {
    const { report, flush, added, ofType } = setup();
    let total = 0;
    for (let n = 1; n <= 1000; n++) {
      total = n * 10.0004;
      await report(video(total, { duration: null }));
      await flush();
      expect(Math.abs(added() - total)).toBeLessThan(0.001);
    }
    expect(ofType('progress.video.watched')).toHaveLength(1000);
  });

  it('a flush that runs before its due time clears it, and the next report schedules a new one', async () => {
    const { report, at, runScheduled, media, added } = setup();
    await report(video(45));
    vi.setSystemTime(START + 58_000);
    await runScheduled(0);
    expect(added()).toBe(45);
    expect((await media()).ast_v1).toMatchObject({ flushDueAt: null });
    vi.setSystemTime(START + 59_000);
    await report(video(55));
    expect(at).toHaveBeenCalledTimes(2);
    expect(at.mock.calls[1]![1]).toEqual(new Date(START + 119_000));
  });

  it('a flush later than the time of a newer one keeps it', async () => {
    const { report, at, runScheduled, media } = setup();
    await report(video(45));
    vi.setSystemTime(START + 61_000);
    await report(video(106));
    vi.setSystemTime(START + 122_000);
    await runScheduled(0);
    const newer = new Date(START + 121_000).toISOString();
    expect((await media()).ast_v1).toMatchObject({ flushDueAt: newer });
    await runScheduled(1);
    expect((await media()).ast_v1).toMatchObject({ flushDueAt: null });
    expect(at).toHaveBeenCalledTimes(2);
  });

  it('addedSeconds is rounded to a thousandth of a second, the highest total is not', async () => {
    const { report, flush, ofType, media } = setup();
    const addedEach = () =>
      ofType('progress.video.watched').map(
        (e) => (e.data as { addedSeconds: number }).addedSeconds,
      );
    await report(video(10.1));
    await flush();
    await report(video(70.7));
    await flush();
    expect(addedEach()).toEqual([10.1, 60.6]);
    await report(video(70.7004));
    await flush();
    expect(addedEach()).toHaveLength(2);
    expect((await media()).ast_v1).toMatchObject({
      highestWatched: 70.7004,
      emittedWatched: 70.7,
    });
    await report(video(70.7008));
    await flush();
    expect(addedEach()).toEqual([10.1, 60.6, 0.001]);
    expect((await media()).ast_v1).toMatchObject({
      highestWatched: 70.7008,
      emittedWatched: 70.7 + 0.001,
    });
    await report(video(70.7009));
    await report(video(70.7009, { furthest: 779 }));
    expect(ofType('progress.video.finished')).toMatchObject([{ data: { addedSeconds: 0 } }]);
    expect((await media()).ast_v1).toMatchObject({ emittedWatched: 70.7 + 0.001 });
  });

  it.each([' ast_v1', 'ast_v1 ', '   '])(
    'an asset that is not an id is stored and is not a video: "%s"',
    async (asset) => {
      const { report, videoEvents, at, media } = setup();
      const record = await report(video(10, { asset }));
      expect(record.position).toEqual({
        [asset]: { seconds: 10, furthest: 10, watched: 10, duration: 780 },
      });
      expect(videoEvents()).toEqual([]);
      expect(at).not.toHaveBeenCalled();
      expect(await media()).toEqual({});
    },
  );

  it('a duration of 0 is not known, so the first report does not finish the video', async () => {
    const { report, videoEvents } = setup();
    await report(video(0, { duration: 0 }));
    await report(video(10, { duration: 0 }));
    expect(videoEvents().map((e) => [e.type, (e.data as { duration: unknown }).duration])).toEqual([
      ['progress.video.started', null],
    ]);
  });

  it.each(['seconds', 'furthest', 'watched', 'duration'])(
    'an item whose %s is above a year is stored and is not a video',
    async (field) => {
      const { report, videoEvents, at, media } = setup();
      const item = video(10, { [field]: 31_536_001 });
      const { asset: _asset, ...state } = item;

      const record = await report(item);

      expect(record.position).toEqual({ ast_v1: state });
      expect(videoEvents()).toEqual([]);
      expect(at).not.toHaveBeenCalled();
      expect(await media()).toEqual({});
    },
  );

  it('an item at the limit of a year is a video', async () => {
    const { report, videoEvents } = setup();
    await report(video(31_536_000, { duration: 31_536_000 }));
    expect(videoEvents().map((e) => e.type)).toEqual([
      'progress.video.started',
      'progress.video.finished',
    ]);
  });

  it('a flush after a total no video has does not throw and loses nothing reported before', async () => {
    const { report, flush, at, runScheduled, videoEvents, added } = setup();
    await report(video(45));
    await report(video(45, { watched: 1e306 }));
    await expect(runScheduled(0)).resolves.toBeUndefined();
    await expect(flush()).resolves.toBeUndefined();
    expect(videoEvents().map((e) => e.type)).toEqual(['progress.video.started']);

    await report(video(50));

    expect(at).toHaveBeenCalledTimes(2);
    await runScheduled(1);
    expect(added()).toBe(50);
  });

  it('a video report after a total no video has starts from nothing watched', async () => {
    const { report, runScheduled, ofType } = setup();
    await report(video(45, { watched: 1e306 }));
    await report(video(20));
    await runScheduled(0);
    expect(ofType('progress.video.watched')).toMatchObject([
      { data: { watchedSeconds: 20, addedSeconds: 20 } },
    ]);
  });

  it('a record tracks 100 videos and stores the reports of any further one as position', async () => {
    const { report, videoEvents, at, media } = setup();
    const videos = (from: number, count: number) =>
      Array.from({ length: count }, (_, i) => video(10, { asset: `ast_${from + i}` }));
    await report(...videos(0, 60));

    const record = await report(...videos(60, 60));

    expect(Object.keys(record.position as object)).toHaveLength(120);
    expect(Object.keys(await media())).toHaveLength(100);
    expect(videoEvents()).toHaveLength(100);
    expect(at).toHaveBeenCalledTimes(100);

    await report(video(20, { asset: 'ast_110', furthest: 780 }));
    expect(videoEvents()).toHaveLength(100);
    expect(at).toHaveBeenCalledTimes(100);

    await report(video(20, { asset: 'ast_5', furthest: 780 }));
    expect(videoEvents().at(-1)).toMatchObject({
      type: 'progress.video.finished',
      data: { assetId: 'ast_5', addedSeconds: 20 },
    });
  });

  it('two videos of one activity are counted apart', async () => {
    const { report, at, videoEvents, svc, flushInput } = setup();
    await report(video(10), video(20, { asset: 'ast_v2' }));
    expect(at.mock.calls.map((call) => call[2].split(':')[1])).toEqual(['ast_v1', 'ast_v2']);
    await svc.flushVideo({ ...flushInput(), assetId: 'ast_v2' });
    expect(videoEvents().at(-1)).toMatchObject({
      type: 'progress.video.watched',
      data: { assetId: 'ast_v2', addedSeconds: 20 },
    });
  });
});
