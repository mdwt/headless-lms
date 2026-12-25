import { describe, expect, it } from 'vitest';
import { ForbiddenError } from '../shared/errors.js';
import { actorWith } from '../organizations/index.js';
import { assetsQueryAccess } from './queries.js';

const page = { page: 1, pageSize: 20 };
const nothing = [
  { type: 'course', everywhere: false, contentIds: [] },
  { type: 'download', everywhere: false, contentIds: [] },
  { type: 'community', everywhere: false, contentIds: [] },
  { type: 'event', everywhere: false, contentIds: [] },
];

describe('assetsQueryAccess', () => {
  it('has an entry for every query', () => {
    expect(Object.keys(assetsQueryAccess).sort()).toEqual([
      'getAsset',
      'listAssetUses',
      'listAssets',
    ]);
  });

  describe('listAssets', () => {
    it('opens the whole library and member uploads to media:read', () => {
      const sarah = actorWith({ id: 'ou_sarah', orgId: 'org_acme', org: ['media:read'] });

      expect(assetsQueryAccess.listAssets(sarah, page)).toEqual({
        orgId: 'org_acme',
        viewerId: 'ou_sarah',
        reach: 'all',
      });
      expect(assetsQueryAccess.listAssets(sarah, { ...page, source: 'member' }).reach).toBe('all');
    });

    it('opens to a caller who may upload to or delete from the library', () => {
      for (const permission of ['media:write', 'media:delete'] as const) {
        expect(assetsQueryAccess.listAssets(actorWith({ org: [permission] }), page).reach).toBe(
          'all',
        );
      }
    });

    it('opens the files of one content item to a caller who may write it', () => {
      const james = actorWith({
        id: 'ou_james',
        orgId: 'org_acme',
        content: { crs_1: ['courses:write'], evt_1: ['events:write'] },
      });

      expect(assetsQueryAccess.listAssets(james, { ...page, contentId: 'crs_1' })).toEqual({
        orgId: 'org_acme',
        viewerId: 'ou_james',
        reach: [
          { type: 'course', everywhere: false, contentIds: ['crs_1'] },
          { type: 'download', everywhere: false, contentIds: [] },
          { type: 'community', everywhere: false, contentIds: [] },
          { type: 'event', everywhere: false, contentIds: ['evt_1'] },
        ],
      });
    });

    it('opens the files of any item of a type the caller may write across the organization', () => {
      const emma = actorWith({ org: ['downloads:write'] });

      expect(assetsQueryAccess.listAssets(emma, { ...page, contentId: 'dl_9' }).reach).toEqual([
        { type: 'course', everywhere: false, contentIds: [] },
        { type: 'download', everywhere: true, contentIds: [] },
        { type: 'community', everywhere: false, contentIds: [] },
        { type: 'event', everywhere: false, contentIds: [] },
      ]);
    });

    it('refuses the library and member uploads to a caller without media:read', () => {
      const james = actorWith({ content: { crs_1: ['courses:write'] } });

      expect(() => assetsQueryAccess.listAssets(james, page)).toThrow(ForbiddenError);
      expect(() =>
        assetsQueryAccess.listAssets(james, { ...page, contentId: 'crs_1', source: 'member' }),
      ).toThrow(ForbiddenError);
    });

    it('leaves another item to the statement, which answers 404 for it as for an item of another type', () => {
      const james = actorWith({ content: { crs_1: ['courses:write'] } });

      expect(assetsQueryAccess.listAssets(james, { ...page, contentId: 'crs_2' }).reach).toEqual([
        { type: 'course', everywhere: false, contentIds: ['crs_1'] },
        { type: 'download', everywhere: false, contentIds: [] },
        { type: 'community', everywhere: false, contentIds: [] },
        { type: 'event', everywhere: false, contentIds: [] },
      ]);
    });

    it('refuses a caller who only reads the content item', () => {
      const reader = actorWith({ content: { crs_1: ['courses:read'] } });

      expect(() => assetsQueryAccess.listAssets(reader, { ...page, contentId: 'crs_1' })).toThrow(
        ForbiddenError,
      );
    });

    it('refuses a caller who holds nothing', () => {
      expect(() => assetsQueryAccess.listAssets(actorWith(), page)).toThrow(ForbiddenError);
      expect(() =>
        assetsQueryAccess.listAssets(actorWith(), { ...page, contentId: 'crs_1' }),
      ).toThrow(ForbiddenError);
    });
  });

  describe('getAsset', () => {
    it('reads every asset with media:read', () => {
      const sarah = actorWith({ id: 'ou_sarah', orgId: 'org_acme', org: ['media:read'] });

      expect(assetsQueryAccess.getAsset(sarah, 'ast_1')).toEqual({
        orgId: 'org_acme',
        viewerId: 'ou_sarah',
        reach: 'all',
      });
    });

    it('lets a member who holds nothing through as themselves, with no reach', () => {
      const emma = actorWith({ id: 'ou_emma', orgId: 'org_acme' });

      expect(assetsQueryAccess.getAsset(emma, 'ast_1')).toEqual({
        orgId: 'org_acme',
        viewerId: 'ou_emma',
        reach: nothing,
      });
    });

    it('carries the items a caller may write', () => {
      const james = actorWith({ content: { cmy_1: ['communities:write'] } });

      expect(assetsQueryAccess.getAsset(james, 'ast_1').reach).toEqual(
        nothing.map((held) =>
          held.type === 'community' ? { ...held, contentIds: ['cmy_1'] } : held,
        ),
      );
    });
  });
});
