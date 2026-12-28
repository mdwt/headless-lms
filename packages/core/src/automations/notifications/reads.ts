import { activityTitle, type ContentService } from '../../content/index.js';
import type {
  ChatService,
  DiscussionService,
  PostService,
  SubscriptionService,
} from '../../discussion/index.js';
import type { EntitlementsService } from '../../entitlements/index.js';
import { UNNAMED_MEMBER, type NotificationSettingsService } from '../../identity/index.js';
import type { OrganizationService } from '../../organizations/index.js';
import type { MailerLookups } from '../../shared/mailer.js';
import type { BodyParser } from '../../shared/ports.js';
import type { ContentType } from '../../types/index.js';
import type { CommunityMailReads, GrantWriter } from '../community-mail.js';
import type { AutomationsRepository, NotificationReads } from '../ports.js';

const CONTENT_TYPES: ContentType[] = ['course', 'download', 'community', 'event'];
const ACCESS_NOTICES = ['access.granted', 'community.welcome'];

async function titleOf(
  content: Pick<ContentService, 'listContentTitles'>,
  orgId: string,
  id: string,
  type: ContentType | 'bundle',
): Promise<string | null> {
  const [found] = await content.listContentTitles(orgId, { ids: [id], type: [type] });
  return found?.title ?? null;
}

export type CommunityMailDeps = {
  content: Pick<
    ContentService,
    'lookupSpace' | 'lookupSpaces' | 'listContentTitles' | 'findBundleItems'
  >;
  entitlements: Pick<
    EntitlementsService,
    | 'communitiesOpenedBy'
    | 'communityMembersAmong'
    | 'spaceOpenersAmong'
    | 'spaceOpeners'
    | 'countActiveSpaceMembers'
    | 'communityIdsOpenedFor'
    | 'grant'
  >;
  organizations: Pick<
    OrganizationService,
    'getById' | 'actorFor' | 'systemActor' | 'holders' | 'findRole' | 'displayNames'
  >;
  posts: Pick<PostService, 'find'>;
  subscriptions: Pick<SubscriptionService, 'followerIds' | 'itemSubscriptions'>;
  discussion: Pick<DiscussionService, 'getComment'>;
  chats: Pick<ChatService, 'chatSummary' | 'latestMessageBody' | 'isBlocked'>;
  bodies: BodyParser;
};

export type NotificationReadsDeps = CommunityMailDeps & {
  content: Pick<
    ContentService,
    'lookupActivity' | 'lookupModule' | 'lookupEvent' | 'publishedAmong'
  >;
  entitlements: Pick<
    EntitlementsService,
    'communityMemberIds' | 'grantedOrgUserIds' | 'contentLostBy'
  >;
  organizations: Pick<OrganizationService, 'getOrgUsersByIds'>;
  posts: Pick<PostService, 'publishedBetween'>;
  subscriptions: Pick<SubscriptionService, 'mutedAmong'>;
  discussion: Pick<DiscussionService, 'commenterIds'>;
  chats: Pick<ChatService, 'unreadInChat' | 'findMessage'>;
  settings: Pick<NotificationSettingsService, 'switchedOn'>;
  notifications: Pick<AutomationsRepository, 'usersNotified'>;
};

export type MailerLookupsDeps = {
  content: Pick<ContentService, 'listContentTitles'>;
  organizations: Pick<OrganizationService, 'getOrgUsersByIds' | 'personIn'>;
};

async function contentItemInfo(
  content: Pick<ContentService, 'listContentTitles'>,
  orgId: string,
  contentId: string,
): Promise<{ id: string; title: string; type: ContentType } | null> {
  const [found] = await content.listContentTitles(orgId, {
    ids: [contentId],
    type: CONTENT_TYPES,
  });
  return found && found.type !== 'bundle'
    ? { id: found.id, title: found.title, type: found.type }
    : null;
}

export function mailerLookups(deps: MailerLookupsDeps): MailerLookups {
  return {
    async orgUserPerson(orgId, orgUserId) {
      const [orgUser] = await deps.organizations.getOrgUsersByIds(orgId, [orgUserId]);
      if (!orgUser) {
        return null;
      }
      const person = await deps.organizations.personIn(orgId, orgUser.userId);
      return person ? { userId: orgUser.userId, email: person.email } : null;
    },
    contentInfo: (orgId, contentId) => contentItemInfo(deps.content, orgId, contentId),
  };
}

export function communityMailReads(deps: CommunityMailDeps): {
  mail: Omit<CommunityMailReads, 'recentMessageRecipients'>;
  grants: GrantWriter;
} {
  const system = (orgId: string) => deps.organizations.systemActor(orgId);
  const mail: Omit<CommunityMailReads, 'recentMessageRecipients'> = {
    communityTitle: (orgId, communityId) => titleOf(deps.content, orgId, communityId, 'community'),
    async space(orgId, spaceId) {
      const space = await deps.content.lookupSpace(orgId, spaceId);
      return space
        ? { name: space.name, communityId: space.communityId, capacity: space.capacity }
        : null;
    },
    async openSpaceNames(orgId, orgUserId, communityId) {
      const names: string[] = [];
      for (const space of await deps.content.lookupSpaces(orgId, communityId)) {
        const openers = await deps.entitlements.spaceOpenersAmong(orgId, space.id, [orgUserId]);
        if (openers.includes(orgUserId)) {
          names.push(space.name);
        }
      }
      return names;
    },
    communitiesOpenedBy: (orgId, grant) => deps.entitlements.communitiesOpenedBy(orgId, grant),
    async bundleContentIds(orgId, bundleId) {
      const items = await deps.content.findBundleItems(orgId, { bundleIds: [bundleId] });
      return items.map((item) => item.contentId);
    },
    communityMembersAmong: (orgId, communityId, ids) =>
      deps.entitlements.communityMembersAmong(orgId, communityId, ids),
    spaceOpenersAmong: (orgId, spaceId, ids) =>
      deps.entitlements.spaceOpenersAmong(orgId, spaceId, ids),
    spaceOpeners: (orgId, spaceId) => deps.entitlements.spaceOpeners(orgId, spaceId),
    holders: (orgId, permission, on) => deps.organizations.holders(orgId, permission, on),
    async heldOnOrg(orgId, orgUserId, permissions) {
      const person = await deps.organizations.actorFor(orgId, orgUserId);
      return person ? permissions.filter((permission) => person.permissions.has(permission)) : [];
    },
    async role(orgId, roleKey) {
      const role = await deps.organizations.findRole(orgId, roleKey);
      return role && { name: role.name, permissions: role.permissions };
    },
    async orgName(orgId) {
      return (await deps.organizations.getById(orgId))?.name ?? null;
    },
    async contentInfo(orgId, item) {
      if ('bundleId' in item) {
        const title = await titleOf(deps.content, orgId, item.bundleId, 'bundle');
        return title === null ? null : { title, type: 'bundle' };
      }
      const found = await contentItemInfo(deps.content, orgId, item.contentId);
      return found && { title: found.title, type: found.type };
    },
    async displayName(orgId, orgUserId) {
      if (orgUserId === null) {
        return UNNAMED_MEMBER;
      }
      return (
        (await deps.organizations.displayNames(orgId, [orgUserId]))[orgUserId] ?? UNNAMED_MEMBER
      );
    },
    postText: (body) => deps.bodies.parse(body).text,
    followerIds: (orgId, postId) => deps.subscriptions.followerIds(orgId, postId),
    async comment(orgId, commentId) {
      const comment = await deps.discussion.getComment(orgId, commentId);
      return comment
        ? {
            orgUserId: comment.orgUserId,
            postId: comment.postId,
            activityId: comment.activityId,
            parentId: comment.parentId,
            body: comment.body,
          }
        : null;
    },
    async post(orgId, postId) {
      const post = await deps.posts.find(orgId, postId);
      return post
        ? {
            title: post.title,
            body: post.body,
            spaceId: post.spaceId,
            orgUserId: post.orgUserId,
            communityId: post.communityId,
          }
        : null;
    },
    async chat(orgId, chatId) {
      const [summary, subscriptions] = await Promise.all([
        deps.chats.chatSummary(orgId, chatId),
        deps.subscriptions.itemSubscriptions(orgId, { type: 'chat', id: chatId }),
      ]);
      if (!summary) {
        return null;
      }
      const mutes = new Map(
        subscriptions
          .filter((subscription) => subscription.state === 'muted')
          .map((subscription) => [subscription.orgUserId, subscription.mutedUntil]),
      );
      return {
        communityId: summary.chat.communityId,
        kind: summary.chat.kind,
        status: summary.chat.status,
        createdBy: summary.chat.createdBy,
        participants: summary.participants.map((participant) => ({
          orgUserId: participant.orgUserId,
          muted: mutes.has(participant.orgUserId),
          mutedUntil: mutes.get(participant.orgUserId) ?? null,
          leftAt: participant.leftAt,
        })),
      };
    },
    latestMessageBody: (orgId, chatId) => deps.chats.latestMessageBody(orgId, chatId),
    pairBlocked: (orgId, communityId, a, b) => deps.chats.isBlocked(orgId, communityId, a, b),
    activeMemberCount: (orgId, spaceId) =>
      deps.entitlements.countActiveSpaceMembers(orgId, spaceId),
    memberCommunityIds: (orgId, orgUserId) =>
      deps.entitlements.communityIdsOpenedFor(orgId, orgUserId),
  };
  return {
    mail,
    grants: {
      grant: (orgId, input) => deps.entitlements.grant(input, system(orgId)),
    },
  };
}

export function notificationReads(deps: NotificationReadsDeps): NotificationReads {
  const { mail } = communityMailReads(deps);
  const userIdsOf = async (
    orgId: string,
    orgUserIds: string[],
  ): Promise<Record<string, string>> => {
    const orgUsers = await deps.organizations.getOrgUsersByIds(orgId, orgUserIds);
    return Object.fromEntries(orgUsers.map((orgUser) => [orgUser.id, orgUser.userId]));
  };
  return {
    ...mail,
    userIdsOf,
    async threadParticipants(orgId, item) {
      if (item.type === 'post') {
        return deps.discussion.commenterIds(orgId, { postId: item.id });
      }
      if (item.type === 'activity') {
        return deps.discussion.commenterIds(orgId, { activityId: item.id });
      }
      return [];
    },
    mutedAmong: (orgId, item, orgUserIds, at) =>
      deps.subscriptions.mutedAmong(orgId, item, orgUserIds, at),
    communityMembers: (orgId, communityId) =>
      deps.entitlements.communityMemberIds(orgId, communityId),
    switchedOn: (orgId, communityId, category, spaceId) =>
      deps.settings.switchedOn(orgId, communityId, category, spaceId),
    courseMembers: (orgId, courseId) => deps.entitlements.grantedOrgUserIds(orgId, courseId),
    contentHolders: (orgId, contentId) => deps.entitlements.grantedOrgUserIds(orgId, contentId),
    publishedAmong: (orgId, contentIds) => deps.content.publishedAmong(orgId, contentIds),
    async openSpaceNamesAmong(orgId, communityId, orgUserIds) {
      const names: Record<string, string[]> = {};
      for (const space of await deps.content.lookupSpaces(orgId, communityId)) {
        const openers = await deps.entitlements.spaceOpenersAmong(orgId, space.id, orgUserIds);
        for (const orgUserId of openers) {
          (names[orgUserId] ??= []).push(space.name);
        }
      }
      return names;
    },
    async toldOfAccess(orgId, contentId, orgUserIds, unpublishedAt) {
      if (orgUserIds.length === 0) {
        return [];
      }
      const people = await userIdsOf(orgId, orgUserIds);
      const userIds = Object.values(people);
      const told = new Set(
        await deps.notifications.usersNotified(orgId, {
          userIds,
          types: ACCESS_NOTICES,
          subjectIds: [contentId],
        }),
      );
      if (unpublishedAt) {
        const items = await deps.content.findBundleItems(orgId, { contentIds: [contentId] });
        const throughBundle = await deps.notifications.usersNotified(orgId, {
          userIds,
          types: ACCESS_NOTICES,
          subjectIds: items.map((item) => item.bundleId),
          before: unpublishedAt,
        });
        throughBundle.forEach((userId) => told.add(userId));
      }
      return orgUserIds.filter((orgUserId) => {
        const userId = people[orgUserId];
        return userId !== undefined && told.has(userId);
      });
    },
    event: (orgId, eventId) => deps.content.lookupEvent(orgId, eventId),
    eventAttendees: (orgId, eventId) => deps.entitlements.grantedOrgUserIds(orgId, eventId),
    contentLostBy: (orgId, grant) => deps.entitlements.contentLostBy(orgId, grant),
    async activity(orgId, activityId) {
      const activity = await deps.content.lookupActivity(orgId, activityId);
      if (!activity) {
        return null;
      }
      const [module, courseTitle] = await Promise.all([
        deps.content.lookupModule(orgId, activity.moduleId),
        titleOf(deps.content, orgId, activity.courseId, 'course'),
      ]);
      if (courseTitle === null) {
        return null;
      }
      return {
        title: activityTitle(activity),
        moduleTitle: module?.title ?? '',
        courseId: activity.courseId,
        courseTitle,
      };
    },
    async message(orgId, messageId) {
      const message = await deps.chats.findMessage(orgId, messageId);
      return message && message.deletedAt === null
        ? { orgUserId: message.orgUserId, chatId: message.chatId, body: message.body }
        : null;
    },
    async postsPublished(orgId, communityId, from, to) {
      const posts = await deps.posts.publishedBetween(orgId, communityId, from, to);
      const [authorNames, spaces] = await Promise.all([
        deps.organizations.displayNames(
          orgId,
          posts.flatMap((post) => (post.orgUserId ? [post.orgUserId] : [])),
        ),
        posts.length > 0 ? deps.content.lookupSpaces(orgId, communityId) : [],
      ]);
      const spaceNames: Record<string, string> = Object.fromEntries(
        spaces.map((space) => [space.id, space.name]),
      );
      return posts.map((post) => ({
        postId: post.postId,
        spaceId: post.spaceId,
        title: post.title,
        authorId: post.orgUserId,
        authorName: post.orgUserId
          ? (authorNames[post.orgUserId] ?? UNNAMED_MEMBER)
          : UNNAMED_MEMBER,
        spaceName: spaceNames[post.spaceId] ?? '',
        commentCount: post.commentCount,
      }));
    },
    unreadInChat: (orgId, chatId, orgUserId) => deps.chats.unreadInChat(orgId, chatId, orgUserId),
  };
}
