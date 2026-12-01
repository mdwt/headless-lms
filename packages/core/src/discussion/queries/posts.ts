import type { AssetLinks, FileUrls } from '../../assets/index.js';
import type { QueryAccess } from '../../shared/queries.js';
import type { Page, PostDetail, PostListItem, PostStatus, PostsQuery } from '../../types/index.js';
import { communityScope, type CommunityScope } from './scope.js';

export interface PostsQueries {
  listPosts(
    communityId: string,
    query: PostsQuery,
    scope: CommunityScope,
  ): Promise<Page<PostListItem>>;
  getPost(postId: string, scope: CommunityScope): Promise<PostDetail>;
}

export const postsQueryAccess: QueryAccess<PostsQueries> = {
  listPosts: (actor, communityId, query) => {
    if (query.flagged !== undefined || query.sort?.replace(/^-/, '') === 'flaggedAt') {
      actor.permissions.require('communities:moderate', communityId);
    }
    return communityScope(actor);
  },
  getPost: (actor) => communityScope(actor),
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
  links: AssetLinks;
}): PostFileUrls {
  return {
    cover: async (file) => {
      if (file.status === 'published') {
        return deps.fileUrls.publicImage(file.orgId, file.postId, file.assetId);
      }
      return file.key === null ? null : deps.links.sign(file.key);
    },
    attachment: (file) =>
      SHOWN_IN_PLACE.test(file.contentType)
        ? deps.links.sign(file.key)
        : deps.links.sign(file.key, file.filename),
  };
}
