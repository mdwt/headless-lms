import { describe, expect, it } from 'vitest';
import { CourseLearnersQuery } from './course-analytics.js';
import { CommunityMembersQuery } from './community.js';
import { EntitlementsOverviewQuery } from './dashboard.js';
import { EventAttendeesQuery } from './events.js';
import { MembersQuery, RoleHoldersQuery } from './members.js';
import { StudentsQuery } from './students.js';

const lists = {
  listStudents: [
    StudentsQuery,
    ['name', 'email', 'joinedAt', 'lastActivityAt', 'avgProgress', 'entitlementCount'],
  ],
  listCourseLearners: [
    CourseLearnersQuery,
    ['name', 'email', 'grantedAt', 'lastActivityAt', 'progress'],
  ],
  listEntitlementsOverview: [
    EntitlementsOverviewQuery,
    ['grantedAt', 'expiresAt', 'status', 'source', 'name', 'email', 'title'],
  ],
  listTeam: [MembersQuery, ['name', 'email', 'role', 'status', 'joinedAt']],
  listCommunityMembers: [CommunityMembersQuery, ['name', 'email']],
  listRolesOn: [RoleHoldersQuery, ['name', 'email', 'role']],
  listEventAttendees: [EventAttendeesQuery, ['grantedAt', 'name', 'email']],
} as const;

describe('people list queries', () => {
  it.each(Object.entries(lists))('%s takes its own sort keys both ways', (_name, [query, keys]) => {
    for (const key of keys) {
      expect(query.parse({ sort: key }).sort).toBe(key);
      expect(query.parse({ sort: `-${key}` }).sort).toBe(`-${key}`);
    }
  });

  it.each(Object.entries(lists))(
    '%s refuses an unknown sort, the old person keys and unknown parameters',
    (_name, [query]) => {
      for (const sort of ['firstName', '-lastName', 'lastActiveAt', 'contentTitle', 'nope']) {
        expect(query.safeParse({ sort }).success, sort).toBe(false);
      }
      expect(query.safeParse({ limit: '5' }).success).toBe(false);
      expect(query.safeParse({ search: 'x'.repeat(201) }).success).toBe(false);
      expect(query.parse({})).toMatchObject({ page: 1, pageSize: 20 });
    },
  );
});
