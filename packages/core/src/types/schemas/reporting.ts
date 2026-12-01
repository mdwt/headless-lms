import { z } from 'zod';
import { idSchema } from './shared.js';

const count = () => z.number().int().min(0);

export const overviewSchema = z
  .object({
    publishedCourses: count().describe('Courses whose status is `published`.'),
    draftCourses: count().describe('Courses whose status is `draft`.'),
    peopleWithAccess: count().describe(
      'People an active grant opens at least one content item to, whatever their role. Each person counts once.',
    ),
    grantsExpiringSoon: count().describe(
      'Active grants, to a content item or a bundle, whose `expiresAt` falls within the next 14 days.',
    ),
    upcomingEvents: count().describe('Published events that have not ended.'),
  })
  .strict();
export type Overview = z.output<typeof overviewSchema>;

export const communityAnalyticsSchema = z
  .object({
    communityId: idSchema,
    memberCount: count().describe(
      'The members of the community, as `listCommunityMembers` counts them: the people an active grant opens the published community to, directly or through a bundle, and the people who hold `communities:read` on it. Each person counts once.',
    ),
    activeMembers: count().describe(
      'People who wrote a post, a comment or a chat message in the community in the last 30 days, whatever its status now. Each person counts once.',
    ),
    messagesSent: count().describe(
      "Messages ever sent in the community's chats, deleted ones included.",
    ),
    flagsRaised: count().describe(
      "Flags ever raised on the community's posts, comments and chat messages, resolved or not.",
    ),
    flagsResolved: count().describe('Of those flags, the ones that are resolved.'),
    grantsLapsed: count().describe(
      'Grants that open the community, to it or to a bundle that holds it now, that are expired: not revoked and past `expiresAt`.',
    ),
    grantsRenewed: count().describe(
      'People who hold such an expired grant and can open the community now through another, active grant. Each person counts once.',
    ),
  })
  .strict();
export type CommunityAnalytics = z.output<typeof communityAnalyticsSchema>;
