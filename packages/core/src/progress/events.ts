import { progressRecordSchema, progressVideoEventSchema } from '../types/schemas/index.js';
import {
  defineEvent,
  type EventOf,
  type EventOfValues,
  type NewDomainEvent,
} from '../shared/ports.js';

const publicProgressRecord = progressRecordSchema
  .pick({
    id: true,
    orgId: true,
    orgUserId: true,
    targetType: true,
    targetId: true,
    startedAt: true,
    completedAt: true,
    createdAt: true,
    updatedAt: true,
  })
  .strip();

export const progressEvents = {
  progressStarted: defineEvent({
    type: 'progress.record.started',
    version: 1,
    data: progressRecordSchema,
    publicData: publicProgressRecord,
  }),
  progressCompleted: defineEvent({
    type: 'progress.record.completed',
    version: 1,
    data: progressRecordSchema,
    publicData: publicProgressRecord,
  }),
  videoStarted: defineEvent({
    type: 'progress.video.started',
    version: 1,
    data: progressVideoEventSchema,
    publicData: progressVideoEventSchema,
  }),
  videoWatched: defineEvent({
    type: 'progress.video.watched',
    version: 1,
    data: progressVideoEventSchema,
    publicData: progressVideoEventSchema,
  }),
  videoFinished: defineEvent({
    type: 'progress.video.finished',
    version: 1,
    data: progressVideoEventSchema,
    publicData: progressVideoEventSchema,
  }),
};

export type ProgressStarted = EventOf<typeof progressEvents.progressStarted>;
export type ProgressCompleted = EventOf<typeof progressEvents.progressCompleted>;
export type ProgressVideoStarted = EventOf<typeof progressEvents.videoStarted>;
export type ProgressVideoWatched = EventOf<typeof progressEvents.videoWatched>;
export type ProgressVideoFinished = EventOf<typeof progressEvents.videoFinished>;
export type ProgressEvent = EventOfValues<typeof progressEvents>;
export type NewProgressEvent = NewDomainEvent<ProgressEvent>;
