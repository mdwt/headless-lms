import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import type { Container } from '../../../app/container.js';
import { resolveActor, resolveCaller } from '../../scope.js';
import {
  CommunityParam,
  CommunityNotificationSettings,
  NotificationSettings,
  PatchNotificationSettings,
  refusals,
} from '../../schemas/index.js';

const CHANNELS =
  'Each category carries the channels it offers on this deployment (in-app first, then email, push and any other), each with `enabled`, `source` (`locked`, `space`, `community`, `spaceDefault` or `default`), `locked`, and `default`, what the channel would be without your own setting at that level.';

const APPLIES = 'A category whose only reason is moderating is left out unless you moderate';

export async function memberNotificationSettingsRoutes(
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
    url: '/api/member/communities/:communityId/settings/notifications',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'getMemberCommunityNotificationSettings',
      tags,
      summary: 'Read how you are told about each notification category in a community',
      description: `For anyone who can open the community: a holder of \`communities:read\` on it, or a member through an active grant while it is published. Returns your own settings only. One entry per category of the community's list in use (the stored list, else the default), in list order. ${APPLIES} this community. ${CHANNELS} A per-space category also lists, in \`spaces\`, every space of the community you can open, in space order, with its name and channels; \`spaces\` is null for any other category. \`digest\` is the community's digest schedule, null when it sends none. 403 for a caller who is not an active member of the organization. 404 when the community does not exist or you cannot open it.`,
      params: CommunityParam,
      response: { 200: CommunityNotificationSettings, ...refusals(403, 404) },
    },
    handler: async (req) =>
      container.queries.identity.getMemberCommunityNotificationSettings(
        req.params.communityId,
        await resolveActor(container, req),
      ),
  });

  r.route({
    method: 'PATCH',
    url: '/api/member/communities/:communityId/settings/notifications',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'setMemberCommunityNotificationSettings',
      tags,
      summary: 'Switch notification categories on or off per channel in a community',
      description:
        'For anyone who can open the community. Each setting switches one category on one channel, for all spaces or, for a per-space category, for one space; `enabled: null` removes your choice so the default applies again. Settings left out keep their values. Nothing else changes; `identity.notification_settings.updated` is emitted with your choices, and the next notification filed under the category uses the new values. Returns the settings as `getMemberCommunityNotificationSettings` reads them afterwards. 400 when the body is invalid. 403 for a caller who is not an active member of the organization. 404 when you cannot open the community. 422 when a category does not exist, does not offer the channel, the channel is locked, or `spaceId` is given for a category that is not per space.',
      params: CommunityParam,
      body: PatchNotificationSettings,
      response: { 200: CommunityNotificationSettings, ...refusals(400, 403, 404, 422) },
    },
    handler: async (req) => {
      const member = await memberOf(req);
      await container.notificationSettings.set(
        { communityId: req.params.communityId },
        req.body.settings,
        member,
      );
      return container.queries.identity.getMemberCommunityNotificationSettings(
        req.params.communityId,
        member,
      );
    },
  });

  r.route({
    method: 'GET',
    url: '/api/member/settings/notifications',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'getMemberNotificationSettings',
      tags,
      summary: 'Read how you are told about notifications outside any community',
      description: `For any active member of the organization; no permission is needed. Returns your own settings only. One entry per category of the organization's list in use (the stored list, else the default), such as access and course content, in list order. ${APPLIES} a course. ${CHANNELS} \`spaces\` is always null here. 403 for a caller who is not an active member of the organization.`,
      response: { 200: NotificationSettings, ...refusals(403) },
    },
    handler: async (req) =>
      container.queries.identity.getMemberNotificationSettings(await resolveActor(container, req)),
  });

  r.route({
    method: 'PATCH',
    url: '/api/member/settings/notifications',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'setMemberNotificationSettings',
      tags,
      summary: 'Switch notification categories outside any community on or off per channel',
      description:
        "For any active member of the organization; no permission is needed. Works like the community settings, against the organization's categories; `enabled: null` removes your choice. Settings left out keep their values, and `identity.notification_settings.updated` is emitted. Returns the settings as `getMemberNotificationSettings` reads them afterwards. 400 when the body is invalid. 403 for a caller who is not an active member of the organization. 422 when a category does not exist, does not offer the channel, the channel is locked, or `spaceId` is given.",
      body: PatchNotificationSettings,
      response: { 200: NotificationSettings, ...refusals(400, 403, 422) },
    },
    handler: async (req) => {
      const member = await memberOf(req);
      await container.notificationSettings.set('org', req.body.settings, member);
      return container.queries.identity.getMemberNotificationSettings(member);
    },
  });
}
