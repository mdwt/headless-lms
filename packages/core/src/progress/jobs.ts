import { z } from 'zod';
import { idSchema, isoDateStringSchema } from '../types/schemas/index.js';
import type { Logger, ScheduledJob } from '../shared/ports.js';
import { noopLogger } from '../shared/logger.js';
import type { ProgressService } from './ports.js';

export const VIDEO_FLUSH_JOB = 'progress.video.flush';

const videoFlushPayload = z
  .object({
    orgId: idSchema,
    recordId: idSchema,
    assetId: idSchema,
    courseId: idSchema,
    dueAt: isoDateStringSchema.optional(),
  })
  .strict();

export interface ProgressJobDeps {
  progress: Pick<ProgressService, 'flushVideo'>;
  logger?: Logger;
}

export function progressJobs(deps: ProgressJobDeps): ScheduledJob[] {
  const logger = deps.logger ?? noopLogger;
  return [
    {
      job: VIDEO_FLUSH_JOB,
      async run(payload, fire) {
        const parsed = videoFlushPayload.safeParse(payload);
        if (!parsed.success) {
          logger.error('video flush payload refused', { job: VIDEO_FLUSH_JOB, fireId: fire.id });
          throw new Error('not a video flush payload');
        }
        await deps.progress.flushVideo(parsed.data);
      },
    },
  ];
}
