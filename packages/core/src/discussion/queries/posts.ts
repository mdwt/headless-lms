import type { FileUrls, SignedFileUrls } from '../../assets/index.js';
import type { Actor, EffectivePermissions } from '../../shared/actor.js';
import type { QueryAccess, QueryScope } from '../../shared/queries.js';
import type { Page, PostDetail, PostListItem, PostStatus, PostsQuery } from '../../types/index.js';
import { MODERATOR_STATUSES, READER_STATUSES } from '../post-visibility.js';

export type PermissionReach = ReturnType<EffectivePermissions['where']>;

export interface CommunityScope extends QueryScope {
  reads: PermissionReach;
  moderates: PermissionReach;
}

export interface PostsScope extends CommunityScope {
  readerStatuses: readonly PostStatus[];
  moderatorStatuses: readonly PostStatus[];
}

export interface PostsQueries {
  listPosts(communityId: string, query: PostsQuery, scope: PostsScope): Promise<Page<PostListItem>>;
  getPost(postId: string, scope: PostsScope): Promise<PostDetail>;
}

export function communityScope(actor: Actor): CommunityScope {
  return {
    orgId: actor.orgId,
    viewerId: actor.id,
    reads: actor.permissions.where('communities:read'),
    moderates: actor.permissions.where('communities:moderate'),
  };
}

function postsScope(actor: Actor): PostsScope {
  return {
    ...communityScope(actor),
    readerStatuses: READER_STATUSES,
    moderatorStatuses: MODERATOR_STATUSES,
  };
}

export const postsQueryAccess: QueryAccess<PostsQueries> = {
  listPosts: (actor, communityId, query) => {
    if (query.flagged !== undefined) {
      actor.permissions.require('communities:moderate', communityId);
    }
    return postsScope(actor);
  },
  getPost: (actor) => postsScope(actor),
};

export interface PostCoverFile {
  orgId: string;
  postId: string;
  status: PostStatus;
  assetId: string;
  key: string | null;
}

export interface PostBodyFile {
  key: string;
  filename: string;
  contentType: string;
}

export interface PostFileUrls {
  cover(file: PostCoverFile): Promise<string | null>;
  attachment(file: PostBodyFile): Promise<string>;
}

const SHOWN_IN_PLACE = /^(image\/(png|jpeg|gif|webp|avif)|video\/.+|audio\/.+|application\/pdf)$/i;

export function createPostFileUrls(deps: {
  fileUrls: Pick<FileUrls, 'publicImage'>;
  signed: SignedFileUrls;
}): PostFileUrls {
  return {
    cover: async (file) => {
      if (file.status === 'published') {
        return deps.fileUrls.publicImage(file.orgId, file.postId, file.assetId);
      }
      return file.key === null ? null : deps.signed.signed({ key: file.key });
    },
    attachment: (file) =>
      deps.signed.signed(
        SHOWN_IN_PLACE.test(file.contentType)
          ? { key: file.key }
          : { key: file.key, saveAs: file.filename },
      ),
  };
}
