// reporting/admin — public surface.
export { AdminReportServiceImpl } from './service.js';
export type { AdminReportServiceParams } from './service.js';
export type {
  AdminReportService,
  AdminReportRepository,
  PeopleReader,
  PermissionsReader,
  SpaceOpenersReader,
} from './ports.js';
export type {
  CommunityMember,
  CommunityMembersQuery,
  Page,
  SpacePlacementStatus,
  SpaceRosterEntry,
  SpaceRosterPage,
  SpaceRosterQuery,
  SpaceRosterRow,
} from './model.js';
