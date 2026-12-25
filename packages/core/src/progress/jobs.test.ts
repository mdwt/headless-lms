import { describe, expect, it, vi } from 'vitest';
import { createCapturingLogger } from '../shared/logger.js';
import type { ProgressService } from './ports.js';
import { progressJobs, VIDEO_FLUSH_JOB } from './jobs.js';

const fire = { id: 'f', startedAt: new Date('2026-07-23T10:01:00.000Z') };
const payload = {
  orgId: 'org_1',
  recordId: 'prg_1',
  assetId: 'ast_1',
  courseId: 'crs_1',
  dueAt: '2026-07-23T10:01:00.000Z',
};

describe('progress jobs', () => {
  it('the flush job passes its payload to flushVideo', async () => {
    const flushVideo = vi.fn<ProgressService['flushVideo']>(async () => {});
    const [job, ...others] = progressJobs({ progress: { flushVideo } });

    await job!.run(payload, fire);

    expect(others).toEqual([]);
    expect(job!.job).toBe('progress.video.flush');
    expect(VIDEO_FLUSH_JOB).toBe('progress.video.flush');
    expect(flushVideo.mock.calls).toEqual([[payload]]);
  });

  it('the flush job takes a payload queued without a due time', async () => {
    const flushVideo = vi.fn<ProgressService['flushVideo']>(async () => {});
    const [job] = progressJobs({ progress: { flushVideo } });
    const { dueAt: _dueAt, ...queued } = payload;

    await job!.run(queued, fire);

    expect(flushVideo.mock.calls).toEqual([[queued]]);
  });

  it.each([
    ['nothing', null],
    ['a course missing', { orgId: 'org_1', recordId: 'prg_1', assetId: 'ast_1' }],
    ['a key too many', { ...payload, watched: 45 }],
  ])('a payload that is not a flush payload is refused: %s', async (_name, refused) => {
    const flushVideo = vi.fn<ProgressService['flushVideo']>(async () => {});
    const { logger, entries } = createCapturingLogger();
    const [job] = progressJobs({ progress: { flushVideo }, logger });

    await expect(job!.run(refused, fire)).rejects.toThrow('not a video flush payload');

    expect(flushVideo).not.toHaveBeenCalled();
    expect(entries).toContainEqual(
      expect.objectContaining({ level: 'error', msg: 'video flush payload refused' }),
    );
  });
});
