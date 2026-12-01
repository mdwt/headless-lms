import type { Actor } from '../../shared/actor.js';
import { ForbiddenError } from '../../shared/errors.js';
import {
  communityScope,
  contentReach,
  type CommunityScope,
  type ContentReach,
  type QueryAccess,
} from '../../shared/queries.js';
import type {
  ActivityCommentsPage,
  CommentsPage,
  CommentThreadsQuery,
  CommentDetail,
  CommentListItem,
  ListCommentsQuery,
  Page,
} from '../../types/index.js';

export interface CommentsScope extends CommunityScope {
  courses: ContentReach;
}

export interface CommentsQueries {
  listActivityComments(
    activityId: string,
    query: CommentThreadsQuery,
    scope: CommentsScope,
  ): Promise<ActivityCommentsPage>;
  listPostComments(
    postId: string,
    query: CommentThreadsQuery,
    scope: CommentsScope,
  ): Promise<Page<CommentListItem>>;
  listComments(query: ListCommentsQuery, scope: CommentsScope): Promise<CommentsPage>;
  getComment(commentId: string, scope: CommentsScope): Promise<CommentDetail>;
}

function scopeOf(actor: Actor): CommentsScope {
  return {
    ...communityScope(actor),
    courses: contentReach(actor, 'courses:read', 'courses:moderate'),
  };
}

export const commentsQueryAccess: QueryAccess<CommentsQueries> = {
  listActivityComments: scopeOf,
  listPostComments: scopeOf,
  listComments: (actor) => {
    const { permissions } = actor;
    if (
      !permissions.anywhere('courses:moderate') &&
      !permissions.anywhere('communities:moderate')
    ) {
      throw new ForbiddenError('You need courses:moderate or communities:moderate');
    }
    return scopeOf(actor);
  },
  getComment: scopeOf,
};
