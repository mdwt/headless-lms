import { z } from 'zod';
import { idSchema } from '../types/schemas/index.js';
import type { Logger, RecurringJob, ScheduledJob } from '../shared/ports.js';
import { noopLogger } from '../shared/logger.js';
import type { AssetsService, OrgDirectory } from './ports.js';

export const UPLOADS_REMOVE_UNATTACHED_JOB = 'assets.uploads.removeUnattached';
export const VIDEOS_REFRESH_JOB = 'assets.videos.refresh';
export const VIDEOS_REPORT_USAGE_JOB = 'assets.videos.reportUsage';
export const VIDEOS_REMOVE_JOB = 'assets.videos.remove';

const videoRemovalPayload = z
  .object({
    orgId: idSchema,
    videos: z.array(z.object({ host: z.string().min(1), key: z.string().min(1) }).strict()),
  })
  .strict();

export interface AssetsJobDeps {
  assets: Pick<
    AssetsService,
    'removeUnattached' | 'refreshDueVideos' | 'reportVideoUsage' | 'removeVideos'
  >;
  orgs: OrgDirectory;
  logger?: Logger;
}

export function assetsJobs(deps: AssetsJobDeps): ScheduledJob[] {
  const logger = deps.logger ?? noopLogger;
  return [
    {
      job: UPLOADS_REMOVE_UNATTACHED_JOB,
      async run(_payload, fire) {
        let failed = 0;
        for (const orgId of await deps.orgs.orgIds()) {
          try {
            await deps.assets.removeUnattached(orgId, fire.startedAt);
          } catch (err) {
            failed += 1;
            logger.error('unattached uploads not swept', { orgId, err });
          }
        }
        if (failed > 0) {
          throw new Error(`unattached uploads of ${failed} orgs could not be swept`);
        }
      },
    },
    {
      job: VIDEOS_REFRESH_JOB,
      async run(_payload, fire) {
        await deps.assets.refreshDueVideos(fire.startedAt);
      },
    },
    {
      job: VIDEOS_REPORT_USAGE_JOB,
      async run(_payload, fire) {
        const { failed } = await deps.assets.reportVideoUsage(fire.startedAt);
        if (failed > 0) {
          throw new Error(`${failed} video usage reports could not be saved`);
        }
      },
    },
    {
      job: VIDEOS_REMOVE_JOB,
      async run(payload, fire) {
        const parsed = videoRemovalPayload.safeParse(payload);
        if (!parsed.success) {
          logger.error('video removal payload refused', {
            job: VIDEOS_REMOVE_JOB,
            fireId: fire.id,
          });
          throw new Error('not a video removal payload');
        }
        const { orgId, videos } = parsed.data;
        const { failed } = await deps.assets.removeVideos(orgId, videos);
        if (failed > 0) {
          throw new Error(`${failed} videos could not be removed at their hosts`);
        }
      },
    },
  ];
}

export const assetsRecurringJobs: RecurringJob[] = [
  { job: UPLOADS_REMOVE_UNATTACHED_JOB, cron: '0 * * * *' },
  { job: VIDEOS_REFRESH_JOB, cron: '* * * * *' },
  { job: VIDEOS_REPORT_USAGE_JOB, cron: '0 14 * * *' },
];
