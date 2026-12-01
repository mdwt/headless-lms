import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Container } from '../../app/container.js';
import { resolveActor } from '../scope.js';
import {
  CommunityAnalytics,
  CommunityDetail,
  CommunityIdParam,
  CommunitySpaceParam,
  CommunitiesPage,
  CommunitiesQuery,
  CreateCommunity,
  CreateSpace,
  NotificationCategoryList,
  OrderedIds,
  ReplaceNotificationCategories,
  SetMute,
  SetSpaceTopics,
  SpaceLinkBody,
  SpaceLinkParam,
  SpaceListItem,
  UpdateCommunity,
  UpdateSpace,
  refusals,
} from '../schemas/index.js';

const SEES = `A caller sees a community they are a member of: one they hold \`communities:read\` on, in any status, and a published community an active grant opens to them. \`communities:moderate\` counts only inside a community the caller is a member of.`;
const LOCKED = `A space the caller cannot open comes back with \`locked\` true, without its description, capacity, settings, topics, links and subscription.`;
const RETURNS_COMMUNITY = `Returns the community as \`getCommunity\` does.`;
const RETURNS_SPACE = `Returns the space as \`getSpace\` does.`;

export async function communitiesRoutes(app: FastifyInstance, container: Container): Promise<void> {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const content = container.content;
  const queries = container.queries.content;
  const tags = ['Communities'];

  r.route({
    method: 'GET',
    url: '/api/communities',
    schema: {
      operationId: 'listCommunities',
      tags,
      summary: 'List communities',
      description: `Needs no permission. ${SEES} Every other community is left out. Each row is the community with its settings, its cover URL, \`memberCount\`, \`spaceCount\` and \`member\` for the caller. Filters: \`search\` (title or description contains) and \`status\`. Sort: \`title\`, \`slug\`, \`status\`, \`createdAt\` or \`updatedAt\`, with \`-\` in front for descending; \`-createdAt\` when absent. 400 for a query value outside these.`,
      querystring: CommunitiesQuery,
      response: { 200: CommunitiesPage, ...refusals(400, 403) },
    },
    handler: async (req) => queries.listCommunities(req.query, await resolveActor(container, req)),
  });

  r.route({
    method: 'POST',
    url: '/api/communities',
    schema: {
      operationId: 'createCommunity',
      tags,
      summary: 'Create a community',
      description: `Requires \`communities:write\` on the org (403 otherwise). Creates the community as a draft with the default direct-message settings, no digest schedule and no spaces; its slug is derived from the title. Emits \`content.community.created\`. ${RETURNS_COMMUNITY} 400 when the body is invalid. 409 when another community of the organization has the same slug.`,
      body: CreateCommunity,
      response: { 201: CommunityDetail, ...refusals(400, 403, 409) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      const communityId = await content.createCommunity(req.body, actor);
      req.log.info({ communityId }, 'community created');
      return reply.code(201).send(await queries.getCommunity(communityId, actor));
    },
  });

  r.route({
    method: 'GET',
    url: '/api/communities/:communityId',
    schema: {
      operationId: 'getCommunity',
      tags,
      summary: 'Get a community',
      description: `Needs no permission. ${SEES} Returns the community with its settings, its cover URL, \`memberCount\`, \`spaceCount\` and \`member\` for the caller. 404 when the community does not exist or the caller does not see it.`,
      params: CommunityIdParam,
      response: { 200: CommunityDetail, ...refusals(403, 404) },
    },
    handler: async (req) =>
      queries.getCommunity(req.params.communityId, await resolveActor(container, req)),
  });

  r.route({
    method: 'PATCH',
    url: '/api/communities/:communityId',
    schema: {
      operationId: 'updateCommunity',
      tags,
      summary: 'Update a community',
      description: `Requires \`communities:write\` on the community (403 otherwise). Changes only the fields sent. \`status\` publishes or unpublishes it: publishing makes it visible to its members and its cover and space images public, unpublishing hides it again and deletes nothing. \`thumbnailAssetId\` must be a ready library image; null clears it. \`settings\` changes only the settings sent: the direct-message settings decide who may message whom from then on, and \`digest\` sets when the community digest goes out, or null stops it; the first digest after a change goes out at the next slot. Emits \`content.community.updated\`. ${RETURNS_COMMUNITY} 400 when the body is invalid. 403 also when \`thumbnailAssetId\` names a file that was not uploaded for the community and the caller lacks \`media:read\`. 404 when the community does not exist. 409 when \`thumbnailAssetId\` is not a ready library file.`,
      params: CommunityIdParam,
      body: UpdateCommunity,
      response: { 200: CommunityDetail, ...refusals(400, 403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await content.updateCommunity(req.params.communityId, req.body, actor);
      return queries.getCommunity(req.params.communityId, actor);
    },
  });

  r.route({
    method: 'DELETE',
    url: '/api/communities/:communityId',
    schema: {
      operationId: 'deleteCommunity',
      tags,
      summary: 'Delete a community',
      description: `Requires \`communities:delete\`. Links to the community from other spaces are removed with it.`,
      params: CommunityIdParam,
      response: { 204: z.void(), ...refusals(403, 404) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      await content.deleteCommunity(req.params.communityId, actor);
      return reply.code(204).send();
    },
  });

  r.route({
    method: 'GET',
    url: '/api/communities/:communityId/notification-categories',
    schema: {
      operationId: 'getCommunityNotificationCategories',
      tags: ['Notifications'],
      summary: "Get a community's notification categories",
      description: `Requires \`communities:read\`. On the community. The list in use for the community, with \`source\` saying whether it is the default or a stored list.`,
      params: CommunityIdParam,
      response: { 200: NotificationCategoryList, ...refusals(403, 404) },
    },
    handler: async (req) =>
      queries.getCommunityNotificationCategories(
        req.params.communityId,
        await resolveActor(container, req),
      ),
  });

  r.route({
    method: 'PUT',
    url: '/api/communities/:communityId/notification-categories',
    schema: {
      operationId: 'replaceCommunityNotificationCategories',
      tags: ['Notifications'],
      summary: "Replace a community's notification categories",
      description: `Requires \`communities:write\`. On the community. Stores the whole list for this community and returns it as \`getCommunityNotificationCategories\` does; other communities keep theirs. 422 when a key repeats, a type cannot be in a community list, a reason is not allowed for its type, a channel is not configured, \`perSpace\` is set on a type that cannot occur in a space, \`spaceDefaults\` appears without \`perSpace\` or names a channel the category does not offer, or earlier categories already cover everything a category covers.`,
      params: CommunityIdParam,
      body: ReplaceNotificationCategories,
      response: { 200: NotificationCategoryList, ...refusals(400, 403, 404, 422) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await container.notificationCategories.community.replace(
        req.params.communityId,
        req.body.categories,
        actor,
      );
      return queries.getCommunityNotificationCategories(req.params.communityId, actor);
    },
  });

  r.route({
    method: 'DELETE',
    url: '/api/communities/:communityId/notification-categories',
    schema: {
      operationId: 'resetCommunityNotificationCategories',
      tags: ['Notifications'],
      summary: 'Go back to the default notification categories for a community',
      description: `Requires \`communities:write\`. On the community. Removes the stored list; the default applies again.`,
      params: CommunityIdParam,
      response: { 204: z.void(), ...refusals(403, 404) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      await container.notificationCategories.community.reset(req.params.communityId, actor);
      return reply.code(204).send();
    },
  });

  r.route({
    method: 'GET',
    url: '/api/communities/:communityId/analytics',
    schema: {
      operationId: 'getCommunityAnalytics',
      tags,
      summary: "A community's membership, activity and moderation figures",
      description:
        'Requires `communities:moderate` on the community or the organization, the permission that covers the people of a community; 403 without it. Returns seven counts for one community: the people an active grant opens it to, the people who wrote a post, a comment or a chat message in the last 30 days, the chat messages ever sent, the flags ever raised and how many of them are resolved, the expired grants that open it, and the people with such an expired grant who can open it now through another grant. There is no filter and no sort. Per-post comment counts are on each post, not here. 404 when the organization has no community with that id.',
      params: CommunityIdParam,
      response: { 200: CommunityAnalytics, ...refusals(403, 404) },
    },
    handler: async (req) =>
      container.queries.reporting.getCommunityAnalytics(
        req.params.communityId,
        await resolveActor(container, req),
      ),
  });

  r.route({
    method: 'GET',
    url: '/api/communities/:communityId/spaces',
    schema: {
      operationId: 'listSpaces',
      tags,
      summary: 'List the spaces in a community',
      description: `Needs no permission. For a caller who sees the community as \`getCommunity\` does. The spaces in order, each with its image URLs, topics, links with the type and title of what they link, \`memberCount\`, and for the caller \`standing\`, \`locked\`, \`full\` and \`subscription\`. A \`by_invite\` space is left out unless the caller opens every space of the community or holds a place in it that is not revoked. ${LOCKED} 404 when the community does not exist or the caller does not see it.`,
      params: CommunityIdParam,
      response: { 200: z.array(SpaceListItem), ...refusals(403, 404) },
    },
    handler: async (req) =>
      queries.listSpaces(req.params.communityId, await resolveActor(container, req)),
  });

  r.route({
    method: 'POST',
    url: '/api/communities/:communityId/spaces',
    schema: {
      operationId: 'createSpace',
      tags,
      summary: 'Create a space',
      description: `Requires \`communities:write\` on the community (403 otherwise). Adds the space after the community's other spaces. Emits \`content.community.space.created\`. ${RETURNS_SPACE} 400 when the body is invalid or an \`all_members\` space is given a capacity. 404 when the community does not exist.`,
      params: CommunityIdParam,
      body: CreateSpace,
      response: { 201: SpaceListItem, ...refusals(400, 403, 404) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      const spaceId = await content.createSpace(req.params.communityId, req.body, actor);
      return reply.code(201).send(await queries.getSpace(req.params.communityId, spaceId, actor));
    },
  });

  r.route({
    method: 'PUT',
    url: '/api/communities/:communityId/spaces/order',
    schema: {
      operationId: 'reorderSpaces',
      tags,
      summary: 'Reorder the spaces in a community',
      description: `Requires \`communities:write\` on the community (403 otherwise). Sets the order of the spaces to the order of \`ids\`. Emits \`content.community.spaces.reordered\`. Returns the spaces as \`listSpaces\` does. 404 when the community does not exist. 409 when \`ids\` is not every space of the community exactly once.`,
      params: CommunityIdParam,
      body: OrderedIds,
      response: { 200: z.array(SpaceListItem), ...refusals(400, 403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await content.reorderSpaces(req.params.communityId, req.body.ids, actor);
      return queries.listSpaces(req.params.communityId, actor);
    },
  });

  r.route({
    method: 'GET',
    url: '/api/communities/:communityId/spaces/:spaceId',
    schema: {
      operationId: 'getSpace',
      tags,
      summary: 'Get a space',
      description: `Needs no permission. For a caller who sees the community as \`getCommunity\` does. The space with its image URLs, topics, links with the type and title of what they link, \`memberCount\`, and for the caller \`standing\`, \`locked\`, \`full\` and \`subscription\`. ${LOCKED} 404 when the space is not in the community, the caller does not see the community, or it is a \`by_invite\` space and the caller neither opens every space nor holds a place in it that is not revoked.`,
      params: CommunitySpaceParam,
      response: { 200: SpaceListItem, ...refusals(403, 404) },
    },
    handler: async (req) =>
      queries.getSpace(
        req.params.communityId,
        req.params.spaceId,
        await resolveActor(container, req),
      ),
  });

  r.route({
    method: 'PATCH',
    url: '/api/communities/:communityId/spaces/:spaceId',
    schema: {
      operationId: 'updateSpace',
      tags,
      summary: 'Update a space',
      description: `Requires \`communities:write\` on the community (403 otherwise). Changes only the fields sent; \`settings\` merges into the current settings. \`coverAssetId\`, \`backgroundAssetId\` and \`iconAssetId\` take ready library images, or null to clear one; in a published community the images are public. Emits \`content.community.space.updated\`. ${RETURNS_SPACE} 400 when the body is invalid or an \`all_members\` space would have a capacity. 403 also when an image was not uploaded for the community and the caller lacks \`media:read\`. 404 when the space is not in the community. 409 when an image is not a ready library file.`,
      params: CommunitySpaceParam,
      body: UpdateSpace,
      response: { 200: SpaceListItem, ...refusals(400, 403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await content.updateSpace(req.params.communityId, req.params.spaceId, req.body, actor);
      return queries.getSpace(req.params.communityId, req.params.spaceId, actor);
    },
  });

  r.route({
    method: 'DELETE',
    url: '/api/communities/:communityId/spaces/:spaceId',
    schema: {
      operationId: 'deleteSpace',
      tags,
      summary: 'Delete a space',
      description: `Requires \`communities:write\`. The space and everything in it go.`,
      params: CommunitySpaceParam,
      response: { 204: z.void(), ...refusals(403, 404) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      await content.deleteSpace(req.params.communityId, req.params.spaceId, actor);
      return reply.code(204).send();
    },
  });

  r.route({
    method: 'PUT',
    url: '/api/communities/:communityId/spaces/:spaceId/topics',
    schema: {
      operationId: 'setSpaceTopics',
      tags,
      summary: 'Replace the topics on a space',
      description: `Requires \`communities:write\` on the community (403 otherwise). The list replaces the current topics: an entry with an \`id\` keeps and renames that topic, one without adds a topic, and a topic left out is deleted. Emits \`content.community.space.updated\`. ${RETURNS_SPACE} 400 when the body is invalid or two entries have the same name. 404 when the space is not in the community. 409 when a topic that posts use would be deleted.`,
      params: CommunitySpaceParam,
      body: SetSpaceTopics,
      response: { 200: SpaceListItem, ...refusals(400, 403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await content.setSpaceTopics(req.params.communityId, req.params.spaceId, req.body, actor);
      return queries.getSpace(req.params.communityId, req.params.spaceId, actor);
    },
  });

  r.route({
    method: 'PUT',
    url: '/api/communities/:communityId/spaces/:spaceId/subscription',
    schema: {
      operationId: 'setSpaceSubscription',
      tags,
      summary: 'Mute a space, or clear your mute',
      description:
        "For anyone who can open the space (404 otherwise, and when the space is not in the community). `muted` stops the space's activity notifying the caller, until `mutedUntil` when given; mentions, actions on the caller and moderation work still notify. `none` clears the mute. The `subscription` field of the space shows the result. 400 when the body is invalid. 403 when the caller is not an active person of the organization.",
      params: CommunitySpaceParam,
      body: SetMute,
      response: { 204: z.void(), ...refusals(400, 403, 404) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      await container.subscriptions.setSpace(
        req.params.communityId,
        req.params.spaceId,
        req.body,
        actor,
      );
      return reply.code(204).send();
    },
  });

  r.route({
    method: 'POST',
    url: '/api/communities/:communityId/spaces/:spaceId/links',
    schema: {
      operationId: 'addSpaceLink',
      tags,
      summary: 'Link a course, download, or community into a space',
      description: `Requires \`communities:write\` on the community (403 otherwise). Adds the link after the space's other links. A link shows the item in the space and grants nothing. Emits \`content.community.space.updated\`. ${RETURNS_SPACE} 400 when the body is invalid. 404 when the space is not in the community, or the content is not a course, download or community of the organization. 409 when the space already links that content.`,
      params: CommunitySpaceParam,
      body: SpaceLinkBody,
      response: { 201: SpaceListItem, ...refusals(400, 403, 404, 409) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      await content.addSpaceLink(
        req.params.communityId,
        req.params.spaceId,
        req.body.contentId,
        actor,
      );
      return reply
        .code(201)
        .send(await queries.getSpace(req.params.communityId, req.params.spaceId, actor));
    },
  });

  r.route({
    method: 'DELETE',
    url: '/api/communities/:communityId/spaces/:spaceId/links/:linkId',
    schema: {
      operationId: 'removeSpaceLink',
      tags,
      summary: 'Remove a link from a space',
      description: `Requires \`communities:write\` on the community (403 otherwise). Removes the link; the linked content itself is untouched. Emits \`content.community.space.updated\`. ${RETURNS_SPACE} 404 when the space is not in the community or has no such link.`,
      params: SpaceLinkParam,
      response: { 200: SpaceListItem, ...refusals(403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await content.removeSpaceLink(
        req.params.communityId,
        req.params.spaceId,
        req.params.linkId,
        actor,
      );
      return queries.getSpace(req.params.communityId, req.params.spaceId, actor);
    },
  });

  r.route({
    method: 'PUT',
    url: '/api/communities/:communityId/spaces/:spaceId/links/order',
    schema: {
      operationId: 'reorderSpaceLinks',
      tags,
      summary: 'Reorder the links in a space',
      description: `Requires \`communities:write\` on the community (403 otherwise). Sets the order of the links to the order of \`ids\`. Emits \`content.community.space.updated\`. ${RETURNS_SPACE} 400 when the body is invalid. 404 when the space is not in the community. 409 when \`ids\` is not every link of the space exactly once.`,
      params: CommunitySpaceParam,
      body: OrderedIds,
      response: { 200: SpaceListItem, ...refusals(400, 403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await content.reorderSpaceLinks(
        req.params.communityId,
        req.params.spaceId,
        req.body.ids,
        actor,
      );
      return queries.getSpace(req.params.communityId, req.params.spaceId, actor);
    },
  });
}
