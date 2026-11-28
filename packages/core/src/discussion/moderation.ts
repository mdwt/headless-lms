import type { FileUrls } from '../assets/index.js';
import type { OrgUserProfile } from '../organizations/index.js';
import type { Actor, EffectivePermissions } from '../shared/actor.js';
import type { Logger } from '../shared/ports.js';
import { noopLogger } from '../shared/logger.js';
import { ForbiddenError, NotFoundError } from '../shared/errors.js';
import type { Person } from '../types/index.js';
import { parseSort } from '../types/schemas/shared.js';
import { authorView, authorsById } from './authors.js';
import { teamBadge } from './rules.js';
import type { CommentAuthor } from './model.js';
import type {
  AuthorPermissionReader,
  AuthorProfileReader,
  ChatService,
  CommunityAccess,
  CommunitySpaceCounter,
  CommunitySummary,
  DiscussionRepository,
  ModerationFlag,
  ModerationItem,
  ModerationItemRef,
  ModerationItemsQuery,
  ModerationService,
  PostService,
} from './ports.js';
import type { Page } from './types.js';

export type ModerationServiceParams = {
  repo: DiscussionRepository;
  access: Pick<CommunityAccess, 'isCommunityMember' | 'openSpaceIds'>;
  spaces: CommunitySpaceCounter;
  posts: Pick<PostService, 'moderationPosts'>;
  chats: Pick<ChatService, 'flaggedMessages'>;
  authors: Pick<AuthorPermissionReader, 'permissionsOfMany'>;
  profiles: AuthorProfileReader;
  fileUrls: FileUrls;
  logger?: Logger;
};

type PersonOf<P> = (record: OrgUserProfile, permissions: EffectivePermissions | undefined) => P;

interface RawFlag {
  id: string;
  orgUserId: string;
  reason: string;
  createdAt: Date;
}

export class ModerationServiceImpl implements ModerationService {
  private readonly repo: DiscussionRepository;
  private readonly access: ModerationServiceParams['access'];
  private readonly spaces: CommunitySpaceCounter;
  private readonly posts: ModerationServiceParams['posts'];
  private readonly chats: ModerationServiceParams['chats'];
  private readonly authors: ModerationServiceParams['authors'];
  private readonly profiles: AuthorProfileReader;
  private readonly fileUrls: FileUrls;
  private readonly logger: Logger;

  constructor(params: ModerationServiceParams) {
    this.repo = params.repo;
    this.access = params.access;
    this.spaces = params.spaces;
    this.posts = params.posts;
    this.chats = params.chats;
    this.authors = params.authors;
    this.profiles = params.profiles;
    this.fileUrls = params.fileUrls;
    this.logger = params.logger ?? noopLogger;
  }

  listItems(
    communityId: string,
    query: ModerationItemsQuery,
    actor: Actor,
  ): Promise<Page<ModerationItem>> {
    return this.list(communityId, query, actor, false, (record) => personOf(record));
  }

  listMemberItems(
    communityId: string,
    query: ModerationItemsQuery,
    actor: Actor,
  ): Promise<Page<ModerationItem<CommentAuthor>>> {
    return this.list(communityId, query, actor, true, (record, permissions) =>
      authorView(actor.orgId, record, this.fileUrls, teamBadge(permissions, communityId)),
    );
  }

  async communitySummary(communityId: string, actor: Actor): Promise<CommunitySummary> {
    const [spaces, moderation] = await Promise.all([
      this.spaces.countSpaces(communityId, actor),
      this.moderationCounts(communityId, actor),
    ]);
    return { spaces, moderation };
  }

  private async moderationCounts(
    communityId: string,
    actor: Actor,
  ): Promise<CommunitySummary['moderation']> {
    if (
      !actor.permissions.has('communities:moderate', communityId) ||
      !(await this.access.isCommunityMember(communityId, actor))
    ) {
      return null;
    }
    const orgId = actor.orgId;
    const spaceIds = await this.access.openSpaceIds(communityId, actor);
    const [pending, posts, comments, flaggedMessages] = await Promise.all([
      this.repo.pendingPostCounts(orgId, spaceIds),
      this.repo.flaggedPostCounts(orgId, spaceIds),
      this.repo.flaggedCommentCounts(orgId, spaceIds),
      this.repo.flaggedMessageCount(orgId, communityId),
    ]);
    return {
      spaces: spaceIds.map((spaceId) => ({
        spaceId,
        pendingPosts: pending[spaceId] ?? 0,
        flaggedPosts: posts[spaceId] ?? 0,
        flaggedComments: comments[spaceId] ?? 0,
      })),
      flaggedMessages,
    };
  }

  private async openSpaces(communityId: string, actor: Actor): Promise<string[]> {
    if (!actor.permissions.has('communities:moderate', communityId)) {
      this.logger.warn('moderation refused — not a moderator', {
        orgId: actor.orgId,
        communityId,
        actorId: actor.id,
      });
      throw new ForbiddenError('You need communities:moderate');
    }
    if (!(await this.access.isCommunityMember(communityId, actor))) {
      throw new NotFoundError('Community', communityId);
    }
    return this.access.openSpaceIds(communityId, actor);
  }

  private async list<P>(
    communityId: string,
    query: ModerationItemsQuery,
    actor: Actor,
    badges: boolean,
    toPerson: PersonOf<P>,
  ): Promise<Page<ModerationItem<P>>> {
    const orgId = actor.orgId;
    const open = await this.openSpaces(communityId, actor);
    if (query.spaceId !== undefined && !open.includes(query.spaceId)) {
      throw new NotFoundError('Space', query.spaceId);
    }
    const { direction } = parseSort(query.sort ?? 'createdAt');
    const search = query.search?.trim() || undefined;
    const page = await this.repo.listModerationItems(orgId, {
      page: query.page,
      pageSize: query.pageSize,
      communityId,
      spaceIds: query.spaceId !== undefined ? [query.spaceId] : open,
      messages: query.spaceId === undefined,
      direction,
      ...(query.kind && { kind: query.kind }),
      ...(search && { search }),
    });
    const ids = (...kinds: ModerationItemRef['kind'][]) =>
      page.rows.filter((row) => kinds.includes(row.kind)).map((row) => row.id);
    const commentIds = ids('flagged_comment');
    const messageIds = ids('flagged_message');
    const [posts, postFlags, comments, commentFlags, messages] = await Promise.all([
      this.posts.moderationPosts(communityId, ids('pending_post', 'flagged_post'), actor),
      this.repo.listOpenPostFlagsOn(orgId, ids('flagged_post')),
      this.repo.findComments(orgId, commentIds),
      this.repo.listOpenCommentReports(orgId, commentIds),
      messageIds.length > 0
        ? this.chats.flaggedMessages(communityId, messageIds, actor)
        : Promise.resolve([]),
    ]);
    const people = [
      ...new Set([
        ...posts.map((post) => post.orgUserId),
        ...comments.map((comment) => comment.orgUserId),
        ...messages.map((entry) => entry.message.orgUserId),
        ...postFlags.map((flag) => flag.orgUserId),
        ...commentFlags.map((flag) => flag.orgUserId),
        ...messages.flatMap((entry) => entry.flags.map((flag) => flag.orgUserId)),
      ]),
    ];
    const [records, permissions] = await Promise.all([
      authorsById(this.profiles, orgId, people),
      badges && people.length > 0
        ? this.authors.permissionsOfMany(orgId, people)
        : Promise.resolve(new Map<string, EffectivePermissions>()),
    ]);
    const person = (orgUserId: string): P | null => {
      const record = records[orgUserId];
      return record ? toPerson(record, permissions.get(orgUserId)) : null;
    };
    const flagsOf = (flags: RawFlag[]): ModerationFlag<P>[] =>
      flags.flatMap((flag) => {
        const flagger = person(flag.orgUserId);
        return flagger
          ? [{ id: flag.id, reason: flag.reason, createdAt: flag.createdAt, person: flagger }]
          : [];
      });
    const postById = new Map(posts.map((post) => [post.id, post]));
    const commentById = new Map(comments.map((comment) => [comment.id, comment]));
    const messageById = new Map(messages.map((entry) => [entry.message.id, entry]));
    const rows = page.rows.flatMap((row): ModerationItem<P>[] => {
      if (row.kind === 'pending_post' || row.kind === 'flagged_post') {
        const post = postById.get(row.id);
        const author = post && person(post.orgUserId);
        if (!post || !author) {
          return [];
        }
        return [
          {
            kind: row.kind,
            spaceId: post.spaceId,
            createdAt: row.createdAt,
            post,
            person: author,
            flags:
              row.kind === 'flagged_post'
                ? flagsOf(postFlags.filter((flag) => flag.postId === post.id))
                : [],
          },
        ];
      }
      if (row.kind === 'flagged_comment') {
        const comment = commentById.get(row.id);
        const author = comment && person(comment.orgUserId);
        if (!comment || !author || comment.postId === null || row.spaceId === null) {
          return [];
        }
        return [
          {
            kind: row.kind,
            spaceId: row.spaceId,
            createdAt: row.createdAt,
            comment: {
              id: comment.id,
              postId: comment.postId,
              body: comment.body,
              status: comment.status,
              createdAt: comment.createdAt,
              updatedAt: comment.updatedAt,
            },
            person: author,
            flags: flagsOf(commentFlags.filter((flag) => flag.commentId === comment.id)),
          },
        ];
      }
      const entry = messageById.get(row.id);
      const sender = entry && person(entry.message.orgUserId);
      if (!entry || !sender) {
        return [];
      }
      return [
        {
          kind: row.kind,
          spaceId: null,
          createdAt: row.createdAt,
          message: entry.message,
          chat: entry.chat,
          person: sender,
          flags: flagsOf(entry.flags),
        },
      ];
    });
    this.logger.debug('moderation items read', {
      orgId,
      communityId,
      rows: rows.length,
      total: page.total,
    });
    return { ...page, rows };
  }
}

function personOf(record: OrgUserProfile): Person {
  return {
    id: record.id,
    firstName: record.firstName,
    lastName: record.lastName,
    email: record.email,
    image: record.image,
  };
}
