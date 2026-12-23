// Re-export only what other contexts may use.
export { ProgressServiceImpl } from './service.js';
export { progressEvents } from './events.js';
export { VIDEO_FLUSH_JOB, progressJobs } from './jobs.js';
export { progressQueryAccess } from './queries.js';
export type { OwnProgressScope, ProgressQueries } from './queries.js';
export type {
  ProgressService,
  ProgressRepository,
  ProgressUnitOfWork,
  ContentAccessReader,
  CourseReader,
  SystemActors,
} from './ports.js';
export type { ProgressRecord, ProgressMedia, ProgressTargetType } from './model.js';
export type {
  ProgressId,
  ProgressTarget,
  ProgressReportItem,
  ReportProgressInput,
} from './types.js';
export type {
  ProgressEvent,
  ProgressStarted,
  ProgressCompleted,
  ProgressVideoStarted,
  ProgressVideoWatched,
  ProgressVideoFinished,
} from './events.js';
