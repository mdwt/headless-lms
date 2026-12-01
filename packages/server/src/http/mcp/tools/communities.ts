import { z } from 'zod';
import {
  CommunitiesPage,
  CommunitiesQuery,
  CommunityAnalytics,
  CommunityDetail,
  CommunityIdParam,
  CommunitySpaceParam,
  CreateCommunity,
  CreateSpace,
  OrderedIds,
  SetSpaceTopics,
  SpaceLinkBody,
  SpaceLinkParam,
  SpaceListItem,
  UpdateCommunity,
  UpdateSpace,
} from '../../schemas/index.js';
import { defineTool, type Tool } from '../tool.js';

const RETURNS_COMMUNITY = 'Returns the community as get_community reads it afterwards.';
const RETURNS_SPACE = 'Returns the space as get_space reads it afterwards.';
const SpaceList = z.object({ spaces: z.array(SpaceListItem) });

export const communityTools: Tool[] = [
  defineTool({
    name: 'list_communities',
    title: 'List communities',
    description:
      'Search and page through the communities the caller sees: every community they hold communities:read on, drafts included, and the published communities a grant opens to them. communities:moderate counts only inside a community the caller is a member of. Each row has the status, the direct-message and digest settings, the member count, the space count and whether the caller is a member. Filter by status, search by title or description. Sort by title, slug, status, createdAt or updatedAt, with - in front for descending; -createdAt by default.',
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: CommunitiesQuery,
    output: CommunitiesPage,
    call: (input, { container, caller }) =>
      container.queries.content.listCommunities(input, caller.actor),
  }),
  defineTool({
    name: 'get_community',
    title: 'Get community',
    description:
      'One community with its status, direct-message and digest settings, member count, space count and whether the caller is a member. Fails when the community does not exist or the caller does not see it.',
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: CommunityIdParam,
    output: CommunityDetail,
    call: ({ communityId }, { container, caller }) =>
      container.queries.content.getCommunity(communityId, caller.actor),
  }),
  defineTool({
    name: 'list_spaces',
    title: 'List spaces',
    description:
      'The spaces of a community the caller sees, in order, each with its access rule, capacity, post settings, topics, links, member count, and for the caller their standing, whether the space is locked or full, and their mute. A space the caller cannot open is locked and comes without its description, settings, topics and links. A by-invite space is left out unless the caller opens every space or holds a place in it.',
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: CommunityIdParam,
    output: SpaceList,
    call: async ({ communityId }, { container, caller }) => ({
      spaces: await container.queries.content.listSpaces(communityId, caller.actor),
    }),
  }),
  defineTool({
    name: 'get_space',
    title: 'Get space',
    description:
      'One space of a community with its access rule, capacity, post settings, topics, links, member count, and for the caller their standing, whether it is locked or full, and their mute. Fails when the space is not in the community or the caller does not see it.',
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: CommunitySpaceParam,
    output: SpaceListItem,
    call: ({ communityId, spaceId }, { container, caller }) =>
      container.queries.content.getSpace(communityId, spaceId, caller.actor),
  }),
  defineTool({
    name: 'create_community',
    title: 'Create community',
    description: `Create a draft community with the default direct-message settings and no spaces. Needs communities:write on the org. Add spaces with create_space and publish it with update_community. ${RETURNS_COMMUNITY}`,
    kind: 'write',
    idempotent: false,
    openWorld: false,
    input: CreateCommunity,
    output: CommunityDetail,
    call: async (input, { container, caller }) => {
      const communityId = await container.content.createCommunity(input, caller.actor);
      return container.queries.content.getCommunity(communityId, caller.actor);
    },
  }),
  defineTool({
    name: 'update_community',
    title: 'Update community',
    description: `Change a community title, description or cover image, publish and unpublish it with status, or change its settings: who may message whom from now on, and when the digest goes out. Needs communities:write on the community. The cover must be a ready image from list_assets; null clears it. Fields and settings left out stay as they are. ${RETURNS_COMMUNITY}`,
    kind: 'write',
    idempotent: true,
    openWorld: false,
    input: UpdateCommunity.extend(CommunityIdParam.shape),
    output: CommunityDetail,
    call: async ({ communityId, ...input }, { container, caller }) => {
      await container.content.updateCommunity(communityId, input, caller.actor);
      return container.queries.content.getCommunity(communityId, caller.actor);
    },
  }),
  defineTool({
    name: 'create_space',
    title: 'Create space',
    description: `Add a space at the end of a community. Needs communities:write on the community. Its access rule decides who can open it: all members, by request or by invite. A space open to all members cannot have a capacity. ${RETURNS_SPACE}`,
    kind: 'write',
    idempotent: false,
    openWorld: false,
    input: CreateSpace.extend(CommunityIdParam.shape),
    output: SpaceListItem,
    call: async ({ communityId, ...input }, { container, caller }) => {
      const spaceId = await container.content.createSpace(communityId, input, caller.actor);
      return container.queries.content.getSpace(communityId, spaceId, caller.actor);
    },
  }),
  defineTool({
    name: 'update_space',
    title: 'Update space',
    description: `Change a space name, description, access rule, capacity, settings, cover, background or icon. Needs communities:write on the community. settings merges into the current settings. Each image must be a ready image from list_assets; null clears it. Fields left out stay as they are. ${RETURNS_SPACE}`,
    kind: 'write',
    idempotent: true,
    openWorld: false,
    input: UpdateSpace.extend(CommunitySpaceParam.shape),
    output: SpaceListItem,
    call: async ({ communityId, spaceId, ...input }, { container, caller }) => {
      await container.content.updateSpace(communityId, spaceId, input, caller.actor);
      return container.queries.content.getSpace(communityId, spaceId, caller.actor);
    },
  }),
  defineTool({
    name: 'reorder_spaces',
    title: 'Reorder spaces',
    description:
      'Set the space order of a community. Needs communities:write on the community. Pass every space id of the community in the new order. Returns the spaces as list_spaces reads them afterwards.',
    kind: 'write',
    idempotent: true,
    openWorld: false,
    input: OrderedIds.extend(CommunityIdParam.shape),
    output: SpaceList,
    call: async ({ communityId, ids }, { container, caller }) => {
      await container.content.reorderSpaces(communityId, ids, caller.actor);
      return { spaces: await container.queries.content.listSpaces(communityId, caller.actor) };
    },
  }),
  defineTool({
    name: 'set_space_topics',
    title: 'Set space topics',
    description: `Replace the topics of a space. Needs communities:write on the community. An entry with an id keeps and renames that topic, one without adds a topic, and a topic left out is deleted. A topic that posts use cannot be deleted. ${RETURNS_SPACE}`,
    kind: 'write',
    idempotent: true,
    openWorld: false,
    input: SetSpaceTopics.extend(CommunitySpaceParam.shape),
    output: SpaceListItem,
    call: async ({ communityId, spaceId, ...input }, { container, caller }) => {
      await container.content.setSpaceTopics(communityId, spaceId, input, caller.actor);
      return container.queries.content.getSpace(communityId, spaceId, caller.actor);
    },
  }),
  defineTool({
    name: 'add_space_link',
    title: 'Add space link',
    description: `Link a course, download or community into a space, after its other links. Needs communities:write on the community. ${RETURNS_SPACE}`,
    kind: 'write',
    idempotent: false,
    openWorld: false,
    input: SpaceLinkBody.extend(CommunitySpaceParam.shape),
    output: SpaceListItem,
    call: async ({ communityId, spaceId, contentId }, { container, caller }) => {
      await container.content.addSpaceLink(communityId, spaceId, contentId, caller.actor);
      return container.queries.content.getSpace(communityId, spaceId, caller.actor);
    },
  }),
  defineTool({
    name: 'reorder_space_links',
    title: 'Reorder space links',
    description: `Set the link order of a space. Needs communities:write on the community. Pass every link id of the space in the new order. ${RETURNS_SPACE}`,
    kind: 'write',
    idempotent: true,
    openWorld: false,
    input: OrderedIds.extend(CommunitySpaceParam.shape),
    output: SpaceListItem,
    call: async ({ communityId, spaceId, ids }, { container, caller }) => {
      await container.content.reorderSpaceLinks(communityId, spaceId, ids, caller.actor);
      return container.queries.content.getSpace(communityId, spaceId, caller.actor);
    },
  }),
  defineTool({
    name: 'remove_space_link',
    title: 'Remove space link',
    description: `Take a link out of a space. Needs communities:write on the community. The linked content itself is kept. ${RETURNS_SPACE}`,
    kind: 'destructive',
    idempotent: true,
    openWorld: false,
    input: SpaceLinkParam,
    output: SpaceListItem,
    call: async ({ communityId, spaceId, linkId }, { container, caller }) => {
      await container.content.removeSpaceLink(communityId, spaceId, linkId, caller.actor);
      return container.queries.content.getSpace(communityId, spaceId, caller.actor);
    },
  }),
  defineTool({
    name: 'delete_space',
    title: 'Delete space',
    description: 'Permanently delete a space with its posts, comments and members.',
    kind: 'destructive',
    idempotent: true,
    openWorld: false,
    input: CommunitySpaceParam,
    call: ({ communityId, spaceId }, { container, caller }) =>
      container.content.deleteSpace(communityId, spaceId, caller.actor),
  }),
  defineTool({
    name: 'delete_community',
    title: 'Delete community',
    description:
      'Permanently delete a community with its spaces. Links to it from other spaces are removed.',
    kind: 'destructive',
    idempotent: true,
    openWorld: false,
    input: CommunityIdParam,
    call: ({ communityId }, { container, caller }) =>
      container.content.deleteCommunity(communityId, caller.actor),
  }),
  defineTool({
    name: 'get_community_analytics',
    title: 'Get community analytics',
    description:
      'Seven counts for one community: the people an active grant opens it to, the people who wrote a post, a comment or a chat message in the last 30 days, the chat messages ever sent, the flags ever raised and how many are resolved, the expired grants that open it, and the people with such a grant who can open it now through another one. Needs communities:moderate on the community.',
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: CommunityIdParam,
    output: CommunityAnalytics,
    call: ({ communityId }, { container, caller }) =>
      container.queries.reporting.getCommunityAnalytics(communityId, caller.actor),
  }),
];
