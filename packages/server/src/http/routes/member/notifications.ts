import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Container } from '../../../app/container.js';
import { InvalidInputError } from '@headless-lms/core/shared/errors';
import { resolveActor, resolveCaller } from '../../scope.js';
import {
  NotificationFilterQuery,
  NotificationIdParam,
  NotificationDetail,
  NotificationListQuery,
  NotificationUnreadCounts,
  NotificationsPage,
  refusals,
} from '../../schemas/index.js';

export async function memberNotificationRoutes(
  app: FastifyInstance,
  container: Container,
): Promise<void> {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const tags = ['Notifications'];

  async function memberOf(req: FastifyRequest) {
    const caller = await resolveCaller(container, req);
    return { ...caller.actor, userId: caller.userId };
  }

  r.route({
    method: 'GET',
    url: '/api/member/notifications',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'listMemberNotifications',
      tags,
      summary: 'List your notifications, newest first, with the unread count of the same filters',
      description:
        "For any active member of the organization; no permission is needed, and each caller reads only their own notifications shown in the app. Sorted by when they were sent, newest first; there is no other sort. Filters combine with AND and the values of one filter with OR: `scope` (`org` for the org list, `community` for every community), `communityId` (one community; with `includeOrg=true` the org list as well), `category`, `reason` (matches a notification with any of the reasons), `type` and `unread=true`. A notification in a community you can no longer open is left out of the rows, `total` and `unreadCount`. Each row joins in the community's title, the space's name, the person who acted with their name, photo and team badge in that community, and the current title, or for a comment or a message the excerpt, of the subject and its parent. The subject, parent and space are returned also when you can no longer open them; one that was deleted is null, and so are a deleted message and a comment or post that is not published, unless you wrote it or moderate where it is, as the comment and post reads show them. `display` is the text stored when it was sent. `unreadCount` counts the unread notifications matching the filters across every page. 400 for `includeOrg` without `communityId` or with `scope`, `communityId` with `scope=org`, or an unknown filter. 403 for a caller who is not an active member of the organization.",
      querystring: NotificationListQuery,
      response: { 200: NotificationsPage, ...refusals(400, 403) },
    },
    handler: async (req) =>
      container.queries.automations.listMemberNotifications(
        req.query,
        await resolveActor(container, req),
      ),
  });

  r.route({
    method: 'GET',
    url: '/api/member/notifications/unread-counts',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'getMemberNotificationUnreadCounts',
      tags,
      summary: 'Count your unread notifications in the org list and in each community',
      description:
        'For any active member of the organization; no permission is needed. `org` counts your unread notifications outside any community. `communities` has one entry for every community you can open, ordered by community id, with 0 when none are unread. A community you can no longer open is left out, the same rule the list applies, so each count equals `unreadCount` of the list filtered to that community with `unread=true`. 403 for a caller who is not an active member of the organization.',
      response: { 200: NotificationUnreadCounts, ...refusals(403) },
    },
    handler: async (req) =>
      container.queries.automations.getMemberNotificationUnreadCounts(await resolveActor(container, req)),
  });

  r.route({
    method: 'GET',
    url: '/api/member/notifications/:notificationId',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'getMemberNotification',
      tags,
      summary: 'Read one of your notifications',
      description:
        'For any active member of the organization; no permission is needed. Returns the notification as the list shows it, with the current titles, names and excerpts joined in. Reading it does not mark it read. 403 for a caller who is not an active member of the organization. 404 when it is not yours, was not shown in the app, or happened in a community you can no longer open.',
      params: NotificationIdParam,
      response: { 200: NotificationDetail, ...refusals(403, 404) },
    },
    handler: async (req) =>
      container.queries.automations.getMemberNotification(
        req.params.notificationId,
        await resolveActor(container, req),
      ),
  });

  r.route({
    method: 'POST',
    url: '/api/member/notifications/:notificationId/read',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'markMemberNotificationRead',
      tags,
      summary: 'Mark one of your notifications read',
      description:
        'For any member of the organization. Marks the notification read and emits `automation.notifications.read`. Marking a read notification keeps its first read time. It acts on any in-app notification of yours, also one in a community you can no longer open, which the list and `getMemberNotification` leave out. 404 when it is not yours.',
      params: NotificationIdParam,
      response: { 204: z.void(), ...refusals(403, 404) },
    },
    handler: async (req, reply) => {
      await container.notificationList.markRead(req.params.notificationId, await memberOf(req));
      return reply.code(204).send();
    },
  });

  r.route({
    method: 'POST',
    url: '/api/member/notifications/read',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'markAllMemberNotificationsRead',
      tags,
      summary: 'Mark your notifications matching the filters read',
      description:
        'For any member of the organization. Takes the filters of the list in the query string, `includeOrg` included; with none, marks every notification read. The filters are the ones the list applies, and the command also marks notifications in communities you can no longer open, which the list leaves out. Emits `automation.notifications.read` with the count when it marked any. 400 when the request has a body.',
      querystring: NotificationFilterQuery,
      response: { 204: z.void(), ...refusals(400, 403) },
    },
    preValidation: async (req) => {
      if (req.body !== undefined) {
        throw new InvalidInputError(
          'Mark-read takes its filters in the query string, not in a body',
        );
      }
    },
    handler: async (req, reply) => {
      await container.notificationList.markAllRead(req.query, await memberOf(req));
      return reply.code(204).send();
    },
  });
}
