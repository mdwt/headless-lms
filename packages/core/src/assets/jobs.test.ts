import { describe, expect, it, vi } from 'vitest';
import { createCapturingLogger } from '../shared/logger.js';
import {
  assetsJobs,
  assetsRecurringJobs,
  UPLOADS_REMOVE_UNATTACHED_JOB,
  VIDEOS_REFRESH_JOB,
  VIDEOS_REPORT_USAGE_JOB,
} from './jobs.js';

const refreshDueVideos = vi.fn(async (_now: Date) => ({ refreshed: 0, failed: 0 }));
const reportVideoUsage = vi.fn(async (_now: Date) => ({ reported: 0, failed: 0 }));
const removeVideos = vi.fn(async () => ({ removed: 0, failed: 0 }));

describe('assets jobs', () => {
  it('sweeps the unattached uploads of every org at the firing time, every hour', async () => {
    const removeUnattached = vi.fn(async () => 0);
    const [job] = assetsJobs({
      assets: { removeUnattached, refreshDueVideos, reportVideoUsage, removeVideos },
      orgs: { orgIds: async () => ['org_1', 'org_2'] },
    });
    const startedAt = new Date('2026-11-05T07:00:01.000Z');

    await job!.run(null, { id: 'f', startedAt });

    expect(job!.job).toBe(UPLOADS_REMOVE_UNATTACHED_JOB);
    expect(removeUnattached.mock.calls).toEqual([
      ['org_1', startedAt],
      ['org_2', startedAt],
    ]);
    expect(assetsRecurringJobs).toContainEqual({
      job: UPLOADS_REMOVE_UNATTACHED_JOB,
      cron: '0 * * * *',
    });
  });

  it('keeps going past an org that fails, then fails the run so it is retried', async () => {
    const removeUnattached = vi.fn(async (orgId: string) => {
      if (orgId === 'org_1') {
        throw new Error('storage down');
      }
      return 1;
    });
    const { logger, entries } = createCapturingLogger();
    const [job] = assetsJobs({
      assets: { removeUnattached, refreshDueVideos, reportVideoUsage, removeVideos },
      orgs: { orgIds: async () => ['org_1', 'org_2'] },
      logger,
    });

    await expect(job!.run(null, { id: 'f', startedAt: new Date() })).rejects.toThrow(
      'unattached uploads of 1 orgs could not be swept',
    );
    expect(removeUnattached).toHaveBeenCalledTimes(2);
    expect(entries).toContainEqual(
      expect.objectContaining({ level: 'error', msg: 'unattached uploads not swept' }),
    );
  });

  it('the refresh job passes the fire time to refreshDueVideos', async () => {
    const orgIds = vi.fn(async () => ['org_1']);
    const jobs = assetsJobs({
      assets: { removeUnattached: async () => 0, refreshDueVideos, reportVideoUsage, removeVideos },
      orgs: { orgIds },
    });
    const startedAt = new Date('2026-12-23T12:01:00.400Z');

    await jobs.find(({ job }) => job === VIDEOS_REFRESH_JOB)!.run(null, { id: 'f', startedAt });

    expect(refreshDueVideos.mock.calls).toEqual([[startedAt]]);
    expect(orgIds).not.toHaveBeenCalled();
  });

  it('the refresh job runs every minute', () => {
    expect(assetsRecurringJobs).toContainEqual({
      job: 'assets.videos.refresh',
      cron: '* * * * *',
    });
    expect(assetsRecurringJobs).toHaveLength(3);
  });

  it('the usage job passes the fire time to reportVideoUsage', async () => {
    const orgIds = vi.fn(async () => ['org_1']);
    const jobs = assetsJobs({
      assets: { removeUnattached: async () => 0, refreshDueVideos, reportVideoUsage, removeVideos },
      orgs: { orgIds },
    });
    const startedAt = new Date('2026-12-24T14:00:00.400Z');

    await jobs
      .find(({ job }) => job === VIDEOS_REPORT_USAGE_JOB)!
      .run(null, { id: 'f', startedAt });

    expect(reportVideoUsage.mock.calls).toEqual([[startedAt]]);
    expect(orgIds).not.toHaveBeenCalled();
  });

  it('the usage job fails when a report could not be saved', async () => {
    const jobs = assetsJobs({
      assets: {
        removeUnattached: async () => 0,
        refreshDueVideos,
        reportVideoUsage: async () => ({ reported: 4, failed: 2 }),
        removeVideos,
      },
      orgs: { orgIds: async () => [] },
    });

    await expect(
      jobs
        .find(({ job }) => job === VIDEOS_REPORT_USAGE_JOB)!
        .run(null, { id: 'f', startedAt: new Date('2026-12-24T14:00:00Z') }),
    ).rejects.toThrow('2 video usage reports could not be saved');
  });

  it('the usage job runs daily at 14:00 UTC', () => {
    expect(assetsRecurringJobs).toContainEqual({
      job: 'assets.videos.reportUsage',
      cron: '0 14 * * *',
    });
  });
});
