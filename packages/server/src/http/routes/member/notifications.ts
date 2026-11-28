import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Container } from '../../../app/container.js';
import { InvalidInputError } from '@headless-lms/core/shared/errors';
import { resolveCaller } from '../../scope.js';
import {
  NotificationFilterQuery,
  NotificationIdParam,
  NotificationListQuery,
  NotificationUnreadCounts,
  NotificationUnreadQuery,
  NotificationView,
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
      summary: 'List your notifications',
      description:
        'For any member of the organization. Filters combine with AND; the values of one filter combine with OR, and `includeOrg=true` with `communityId` adds the org list, so one query reads a community with the course and account notifications. `search` matches the text stored when it was sent (names, titles, excerpts). Newest first unless `sort=createdAt`. 400 for `includeOrg` without `communityId` or with `scope`. Each notification carries the current titles, names and excerpts of what it refers to; a subject or parent you can no longer open, or that was deleted, is null. `display` is the text stored when it was sent. The unread count of the same filters is `getMemberNotificationUnreadCounts`.',
      querystring: NotificationListQuery,
      response: { 200: NotificationsPage, ...refusals(400, 403) },
    },
    handler: async (req) => {
      const { page, pageSize, search, sort, ...filter } = req.query;
      return container.reporting.member.notifications(
        filter,
        { page, pageSize, ...(search && { search }), ...(sort && { sort }) },
        await memberOf(req),
      );
    },
  });

  r.route({
    method: 'GET',
    url: '/api/member/notifications/unread-counts',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'getMemberNotificationUnreadCounts',
      tags,
      summary: 'Count your unread notifications',
      description:
        'For any member of the organization. Takes the filters of the list, `unread` excepted, with the same rules: filters combine with AND, the values of one filter with OR, and `includeOrg=true` with `communityId` adds the org list. `unread` counts your unread notifications matching them, the same number as the list total with those filters and `unread=true`; `org` counts those in the org list and `communities` those in each community you can open, one entry per community. With no filters it counts every unread notification. 400 for `includeOrg` without `communityId` or with `scope`.',
      querystring: NotificationUnreadQuery,
      response: { 200: NotificationUnreadCounts, ...refusals(400, 403) },
    },
    handler: async (req) => {
      return container.reporting.member.notificationUnreadCounts(req.query, await memberOf(req));
    },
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
        'For any member of the organization. The notification as the list shows it, with current titles, names and excerpts; reading it does not mark it read. 404 when it is not yours or was not shown in the app.',
      params: NotificationIdParam,
      response: { 200: NotificationView, ...refusals(403, 404) },
    },
    handler: async (req) => {
      return container.reporting.member.notification(
        req.params.notificationId,
        await memberOf(req),
      );
    },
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
        'For any member of the organization. Marking a read notification keeps its first read time. 404 when it is not yours.',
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
        'For any member of the organization. Takes the filters of the list in the query string, `includeOrg` included; with none, marks every notification read. 400 when the request has a body.',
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
