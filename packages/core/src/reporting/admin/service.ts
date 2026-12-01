import type { Actor } from '../../shared/actor.js';
import { NotFoundError } from '../../shared/errors.js';
import type { EventsService } from '../../content/index.js';
import type {
  CommunityAnalytics,
  CourseAnalytics,
  EventAnalytics,
  OverviewStats,
  StudentAnalytics,
} from './model.js';
import type { AdminReportRepository, AdminReportService } from './ports.js';

export type AdminReportServiceParams = {
  repo: AdminReportRepository;
  events: Pick<EventsService, 'findEvent'>;
};

export class AdminReportServiceImpl implements AdminReportService {
  private readonly repo: AdminReportRepository;
  private readonly events: Pick<EventsService, 'findEvent'>;

  constructor(params: AdminReportServiceParams) {
    this.repo = params.repo;
    this.events = params.events;
  }

  async overview(actor: Actor): Promise<OverviewStats> {
    actor.permissions.require('analytics:read');
    return this.repo.overview(actor.orgId);
  }

  async courseAnalytics(courseId: string, actor: Actor): Promise<CourseAnalytics> {
    actor.permissions.require('progress:read', courseId);
    return found(await this.repo.courseAnalytics(actor.orgId, courseId), 'Course', courseId);
  }

  async studentAnalytics(id: string, actor: Actor): Promise<StudentAnalytics> {
    actor.permissions.require('people:read');
    return found(await this.repo.studentAnalytics(actor.orgId, id), 'Student', id);
  }

  async communityAnalytics(communityId: string, actor: Actor): Promise<CommunityAnalytics> {
    actor.permissions.require('communities:read', communityId);
    return found(
      await this.repo.communityAnalytics(actor.orgId, communityId),
      'Community',
      communityId,
    );
  }

  async eventAnalytics(eventId: string, actor: Actor): Promise<EventAnalytics> {
    actor.permissions.require('events:read', eventId);
    const event = found(await this.events.findEvent(eventId, actor), 'Event', eventId);
    const figures = await this.repo.eventAnalytics(actor.orgId, eventId, event.startsAt);
    return { ...figures, capacity: event.settings.capacity };
  }
}

function found<T>(value: T | null | undefined, what: string, id: string): T {
  if (value === null || value === undefined) {
    throw new NotFoundError(what, id);
  }
  return value;
}
