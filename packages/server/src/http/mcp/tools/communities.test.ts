import { describe, expect, it } from 'vitest';
import { OWNER, runCase, toolSpecs, type ToolCase } from '../test-support.js';
import { dmSettingsDefaults } from '@headless-lms/core/schemas';
import { communityTools } from './communities.js';

const AT = new Date('2026-05-12T16:00:00.000Z');
const COMMUNITY = {
  orgId: 'org_1',
  id: 'cmy_1',
  type: 'community',
  title: 'Founders',
  slug: 'founders',
  description: '',
  status: 'draft',
  thumbnailAssetId: null,
  thumbnailUrl: null,
  settings: { dm: dmSettingsDefaults, digest: null },
  createdAt: AT,
  updatedAt: AT,
  memberCount: 0,
  spaceCount: 1,
  member: true,
};
const SPACE = {
  orgId: 'org_1',
  id: 'spc_1',
  communityId: 'cmy_1',
  name: 'Wins',
  description: '',
  seq: 0,
  accessRule: 'by_request',
  capacity: 20,
  settings: { comments: true, reactions: true, requireReview: false },
  coverAssetId: null,
  backgroundAssetId: null,
  iconAssetId: null,
  createdAt: AT,
  updatedAt: AT,
  coverUrl: null,
  backgroundUrl: null,
  iconUrl: null,
  topics: [],
  links: [],
  memberCount: 0,
  standing: null,
  locked: false,
  full: false,
  subscription: null,
};
const getCommunity = {
  service: 'queries.content.getCommunity',
  expected: ['cmy_1', OWNER],
  returns: COMMUNITY,
};
const getSpace = {
  service: 'queries.content.getSpace',
  expected: ['cmy_1', 'spc_1', OWNER],
  returns: SPACE,
};

const cases: ToolCase[] = [
  {
    tool: 'list_communities',
    args: { status: 'published', sort: '-updatedAt' },
    service: 'queries.content.listCommunities',
    expected: [{ page: 1, pageSize: 20, status: 'published', sort: '-updatedAt' }, OWNER],
    returns: { rows: [COMMUNITY], total: 1, page: 1, pageSize: 20 },
  },
  {
    tool: 'get_community',
    args: { communityId: 'cmy_1' },
    service: 'queries.content.getCommunity',
    expected: ['cmy_1', OWNER],
    returns: COMMUNITY,
  },
  {
    tool: 'list_spaces',
    args: { communityId: 'cmy_1' },
    service: 'queries.content.listSpaces',
    expected: ['cmy_1', OWNER],
    returns: [SPACE],
    shown: { spaces: [SPACE] },
  },
  {
    tool: 'get_space',
    args: { communityId: 'cmy_1', spaceId: 'spc_1' },
    service: 'queries.content.getSpace',
    expected: ['cmy_1', 'spc_1', OWNER],
    returns: SPACE,
  },
  {
    tool: 'create_community',
    args: { title: 'Founders' },
    service: 'content.createCommunity',
    expected: [{ title: 'Founders' }, OWNER],
    returns: 'cmy_1',
    reads: getCommunity,
  },
  {
    tool: 'update_community',
    args: { communityId: 'cmy_1', status: 'published' },
    service: 'content.updateCommunity',
    expected: ['cmy_1', { status: 'published' }, OWNER],
    returns: undefined,
    reads: getCommunity,
  },
  {
    tool: 'update_community',
    args: { communityId: 'cmy_1', settings: { memberToMember: false, digest: null } },
    service: 'content.updateCommunity',
    expected: ['cmy_1', { settings: { memberToMember: false, digest: null } }, OWNER],
    returns: undefined,
    reads: getCommunity,
  },
  {
    tool: 'create_space',
    args: { communityId: 'cmy_1', name: 'Wins', accessRule: 'by_request' },
    service: 'content.createSpace',
    expected: ['cmy_1', { name: 'Wins', accessRule: 'by_request' }, OWNER],
    returns: 'spc_1',
    reads: getSpace,
  },
  {
    tool: 'update_space',
    args: { communityId: 'cmy_1', spaceId: 'spc_1', capacity: 20 },
    service: 'content.updateSpace',
    expected: ['cmy_1', 'spc_1', { capacity: 20 }, OWNER],
    returns: undefined,
    reads: getSpace,
  },
  {
    tool: 'reorder_spaces',
    args: { communityId: 'cmy_1', ids: ['spc_2', 'spc_1'] },
    service: 'content.reorderSpaces',
    expected: ['cmy_1', ['spc_2', 'spc_1'], OWNER],
    returns: undefined,
    reads: { service: 'queries.content.listSpaces', expected: ['cmy_1', OWNER], returns: [SPACE] },
    shown: { spaces: [SPACE] },
  },
  {
    tool: 'set_space_topics',
    args: { communityId: 'cmy_1', spaceId: 'spc_1', topics: [{ id: 'top_1', name: 'Intros' }] },
    service: 'content.setSpaceTopics',
    expected: ['cmy_1', 'spc_1', { topics: [{ id: 'top_1', name: 'Intros' }] }, OWNER],
    returns: undefined,
    reads: getSpace,
  },
  {
    tool: 'add_space_link',
    args: { communityId: 'cmy_1', spaceId: 'spc_1', contentId: 'crs_1' },
    service: 'content.addSpaceLink',
    expected: ['cmy_1', 'spc_1', 'crs_1', OWNER],
    returns: undefined,
    reads: getSpace,
  },
  {
    tool: 'reorder_space_links',
    args: { communityId: 'cmy_1', spaceId: 'spc_1', ids: ['lnk_2', 'lnk_1'] },
    service: 'content.reorderSpaceLinks',
    expected: ['cmy_1', 'spc_1', ['lnk_2', 'lnk_1'], OWNER],
    returns: undefined,
    reads: getSpace,
  },
  {
    tool: 'remove_space_link',
    args: { communityId: 'cmy_1', spaceId: 'spc_1', linkId: 'lnk_1' },
    service: 'content.removeSpaceLink',
    expected: ['cmy_1', 'spc_1', 'lnk_1', OWNER],
    returns: undefined,
    reads: getSpace,
  },
  {
    tool: 'delete_space',
    args: { communityId: 'cmy_1', spaceId: 'spc_1' },
    service: 'content.deleteSpace',
    expected: ['cmy_1', 'spc_1', OWNER],
    returns: undefined,
  },
  {
    tool: 'delete_community',
    args: { communityId: 'cmy_1' },
    service: 'content.deleteCommunity',
    expected: ['cmy_1', OWNER],
    returns: undefined,
  },
  {
    tool: 'get_community_analytics',
    args: { communityId: 'cmy_1' },
    service: 'reporting.admin.communityAnalytics',
    expected: ['cmy_1', OWNER],
  },
];

describe('community tools', () => {
  it('declare their operation and hints', () => {
    expect(toolSpecs(communityTools)).toEqual([
      ['list_communities', 'read', true, false],
      ['get_community', 'read', true, false],
      ['list_spaces', 'read', true, false],
      ['get_space', 'read', true, false],
      ['create_community', 'write', false, false],
      ['update_community', 'write', true, false],
      ['create_space', 'write', false, false],
      ['update_space', 'write', true, false],
      ['reorder_spaces', 'write', true, false],
      ['set_space_topics', 'write', true, false],
      ['add_space_link', 'write', false, false],
      ['reorder_space_links', 'write', true, false],
      ['remove_space_link', 'destructive', true, false],
      ['delete_space', 'destructive', true, false],
      ['delete_community', 'destructive', true, false],
      ['get_community_analytics', 'read', true, false],
    ]);
  });

  it.each(cases)('$tool calls $service once', (c) => runCase(communityTools, c));
});
