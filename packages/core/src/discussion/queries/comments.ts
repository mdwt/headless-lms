import type { Actor, EffectivePermissions } from '../../shared/actor.js';
import { ForbiddenError } from '../../shared/errors.js';
import type { QueryAccess, QueryScope } from '../../shared/queries.js';
import type {
  ActivityCommentsPage,
  CommentsPage,
  CommentThreadsQuery,
  CommentView,
  ListCommentsQuery,
  Page,
} from '../../types/index.js';

export type PermissionReach = ReturnType<EffectivePermissions['where']>;

export interface CommentsScope extends QueryScope {
  courses: { reads: PermissionReach; moderates: PermissionReach };
  communities: { reads: PermissionReach; moderates: PermissionReach };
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
  ): Promise<Page<CommentView>>;
  listComments(query: ListCommentsQuery, scope: CommentsScope): Promise<CommentsPage>;
  getComment(commentId: string, scope: CommentsScope): Promise<CommentView>;
}

function scopeOf(actor: Actor): CommentsScope {
  const { permissions } = actor;
  return {
    orgId: actor.orgId,
    viewerId: actor.id,
    courses: {
      reads: permissions.where('courses:read'),
      moderates: permissions.where('courses:moderate'),
    },
    communities: {
      reads: permissions.where('communities:read'),
      moderates: permissions.where('communities:moderate'),
    },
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
