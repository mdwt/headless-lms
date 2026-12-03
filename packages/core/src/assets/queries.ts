import type { Actor } from '../shared/actor.js';
import { ForbiddenError } from '../shared/errors.js';
import { scopeOf as viewerOf, type QueryAccess, type QueryScope } from '../shared/queries.js';
import type {
  AssetDetail,
  AssetListItem,
  AssetUse,
  AssetsQuery,
  ContentType,
  Page,
} from '../types/index.js';
import { ITEM_WRITE_PERMISSION } from './item-permissions.js';

export interface AssetReach {
  type: ContentType;
  everywhere: boolean;
  contentIds: string[];
}

export interface AssetScope extends QueryScope {
  reach: 'all' | AssetReach[];
}

export interface AssetsQueries {
  listAssets(query: AssetsQuery, scope: AssetScope): Promise<Page<AssetListItem>>;
  getAsset(id: string, scope: AssetScope): Promise<AssetDetail>;
  listAssetUses(id: string, scope: AssetScope): Promise<AssetUse[]>;
}

function reachOf(actor: Actor): AssetScope['reach'] {
  if (actor.permissions.has('media:read')) {
    return 'all';
  }
  return (Object.keys(ITEM_WRITE_PERMISSION) as ContentType[]).map((type) => {
    const held = actor.permissions.where(ITEM_WRITE_PERMISSION[type]);
    return { type, everywhere: held.org, contentIds: held.content };
  });
}

function scopeOf(actor: Actor): AssetScope {
  return { ...viewerOf(actor), reach: reachOf(actor) };
}

export const assetsQueryAccess: QueryAccess<AssetsQueries> = {
  listAssets: (actor, query) => {
    const scope = scopeOf(actor);
    if (scope.reach === 'all') {
      return scope;
    }
    const contentId = query.contentId;
    if (contentId === undefined || (query.source ?? 'library') !== 'library') {
      throw new ForbiddenError('You need media:read');
    }
    if (!scope.reach.some((held) => held.everywhere || held.contentIds.length > 0)) {
      throw new ForbiddenError('You need media:read or the write permission of the content item');
    }
    return scope;
  },
  getAsset: scopeOf,
  listAssetUses: scopeOf,
};
