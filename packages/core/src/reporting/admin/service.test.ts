import { describe, expect, it, vi } from 'vitest';
import { actorWith } from '../../organizations/index.js';
import { ForbiddenError, NotFoundError } from '../../shared/errors.js';
import type { AdminReportRepository } from './ports.js';
import { AdminReportServiceImpl } from './service.js';

function fakeRepo(): AdminReportRepository {
  return {
    overview: vi.fn(async () => ({
      publishedCourses: 0,
      draftCourses: 0,
      activeStudents: 0,
      expiringSoon: 0,
      upcomingEvents: 3,
    })),
    courseAnalytics: vi.fn(async () => null),
    studentAnalytics: vi.fn(async () => null),
    communityAnalytics: vi.fn(async () => null),
    eventAnalytics: vi.fn(async () => ({
      attendees: 9,
      bySource: { self: 7, manual: 1, automation: 0, bundle: 1 },
      revoked: 1,
      grantsOverTime: [{ date: '2026-05-01', count: 8 }],
    })),
  };
}

const EVENT_STARTS = new Date('2026-05-12T16:00:00Z');

const events = {
  findEvent: vi.fn(async (id: string) =>
    id === 'evn_1' ? ({ id, startsAt: EVENT_STARTS, settings: { capacity: 20 } } as never) : null,
  ),
};

function build() {
  const repo = fakeRepo();
  return { repo, svc: new AdminReportServiceImpl({ repo, events }) };
}

describe('AdminReportService', () => {
  it('refuses every method a person can call to an actor who holds nothing', async () => {
    const { svc, repo } = build();
    const nobody = actorWith();
    const calls: [string, () => Promise<unknown>][] = [
      ['overview', () => svc.overview(nobody)],
      ['courseAnalytics', () => svc.courseAnalytics('crs_1', nobody)],
      ['studentAnalytics', () => svc.studentAnalytics('ou_james', nobody)],
      ['communityAnalytics', () => svc.communityAnalytics('cmy_1', nobody)],
      ['eventAnalytics', () => svc.eventAnalytics('evn_1', nobody)],
    ];
    for (const [name, call] of calls) {
      await expect(call(), name).rejects.toThrow(ForbiddenError);
    }
    for (const read of Object.values(repo)) {
      expect(read).not.toHaveBeenCalled();
    }
  });

  it('opens course analytics with progress:read on that course only', async () => {
    const { svc } = build();
    const james = actorWith({ content: { crs_1: ['progress:read'] } });
    await expect(svc.courseAnalytics('crs_1', james)).rejects.toThrow(NotFoundError);
    await expect(svc.courseAnalytics('crs_2', james)).rejects.toThrow(ForbiddenError);
  });

  it('opens community analytics with communities:read on that community only', async () => {
    const { svc } = build();
    const host = actorWith({ content: { cmy_1: ['communities:read'] } });
    await expect(svc.communityAnalytics('cmy_1', host)).rejects.toThrow(NotFoundError);
    await expect(svc.communityAnalytics('cmy_2', host)).rejects.toThrow(ForbiddenError);
  });

  it('counts the upcoming events in the org overview', async () => {
    const { svc } = build();
    await expect(svc.overview(actorWith({ org: ['analytics:read'] }))).resolves.toMatchObject({
      upcomingEvents: 3,
    });
  });

  it('answers 404 for the analytics of an event that does not exist', async () => {
    const { svc, repo } = build();
    const sarah = actorWith({ org: ['events:read'] });
    await expect(svc.eventAnalytics('evn_9', sarah)).rejects.toThrow(NotFoundError);
    expect(repo.eventAnalytics).not.toHaveBeenCalled();
  });

  it("adds the event's capacity to its figures, counting grants before the start", async () => {
    const { svc, repo } = build();
    const sarah = actorWith({ orgId: 'org_1', org: ['events:read'] });
    await expect(svc.eventAnalytics('evn_1', sarah)).resolves.toEqual({
      attendees: 9,
      capacity: 20,
      bySource: { self: 7, manual: 1, automation: 0, bundle: 1 },
      revoked: 1,
      grantsOverTime: [{ date: '2026-05-01', count: 8 }],
    });
    expect(repo.eventAnalytics).toHaveBeenCalledWith('org_1', 'evn_1', EVENT_STARTS);
  });
});
