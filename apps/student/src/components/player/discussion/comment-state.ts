// Everything about an activity's comments that is not React: grouping,
// permissions and the optimistic transitions. Kept separate so the rules are
// testable without a renderer, the way lib/video-tracking.ts is.
import type {
  ActivityCommentsPage,
  CommentAuthor,
  CommentsConfig,
  CommentSummary,
  CommentView,
  ReactionCounts,
  ReactionEmoji,
} from "@/lib/api/types";

export type CommentsStatus = "loading" | "ready" | "error" | "off";

export interface CommentsPanelState {
  status: CommentsStatus;
  config: CommentsConfig | null;
  comments: CommentView[];
  posted: string[];
  count: number;
  nextPage: number | null;
  loadingMore: boolean;
  /** Set by a failed mutation; the comments stay on screen. */
  error: string | null;
}

export const initialCommentsState: CommentsPanelState = {
  status: "loading",
  config: null,
  comments: [],
  posted: [],
  count: 0,
  nextPage: null,
  loadingMore: false,
  error: null,
};

export type CommentsAction =
  | { kind: "loading" }
  | {
      kind: "loaded";
      config: CommentsConfig;
      summary: CommentSummary;
      page: ActivityCommentsPage;
    }
  | { kind: "loadingMore" }
  | {
      kind: "more";
      summary: CommentSummary;
      page: ActivityCommentsPage;
      askedWithPosted: string[];
    }
  | { kind: "failed"; message: string }
  | { kind: "inserted"; comment: CommentView }
  | { kind: "replaced"; id: string; comment: CommentView }
  | { kind: "removed"; id: string; by: CommentAuthor }
  | { kind: "reacted"; id: string; reactions: ReactionCounts; viewerReaction?: ReactionEmoji }
  /** Rollback: put back the snapshot taken before an optimistic change. */
  | { kind: "restored"; comments: CommentView[]; count: number };

function nextPageOf(page: ActivityCommentsPage, shown = 0): number | null {
  return page.page * page.pageSize + shown < page.total ? page.page + 1 : null;
}

function served(comments: CommentView[], id: string): boolean {
  const comment = comments.find((c) => c.id === id);
  if (!comment) return false;
  return (
    comment.status !== "removed" ||
    comments.some((c) => c.parentId === id && c.status !== "removed")
  );
}

function mapOne(
  comments: CommentView[],
  id: string,
  fn: (c: CommentView) => CommentView,
): CommentView[] {
  return comments.map((c) => (c.id === id ? fn(c) : c));
}

export function commentsReducer(
  state: CommentsPanelState,
  action: CommentsAction,
): CommentsPanelState {
  switch (action.kind) {
    case "loading":
      return { ...state, status: "loading", error: null };
    case "loaded": {
      const { config, summary, page } = action;
      // Disabled for the course and hidden on the activity look the same to a
      // reader: the section renders nothing at all, not an empty state.
      const off = !config.enabled;
      return {
        status: off ? "off" : "ready",
        config,
        comments: page.rows,
        posted: [],
        count: summary.comments,
        nextPage: nextPageOf(page),
        loadingMore: false,
        error: null,
      };
    }
    case "loadingMore":
      return { ...state, loadingMore: true };
    case "more": {
      const incoming = new Set(action.page.rows.map((c) => c.id));
      const posted = state.posted.filter((id) => !incoming.has(id));
      const waiting = new Set(posted);
      const kept = state.comments.filter((c) => !incoming.has(c.id));
      const isWaiting = (c: CommentView) =>
        waiting.has(c.id) || (c.parentId !== null && waiting.has(c.parentId));
      const comments = [
        ...kept.filter((c) => !isWaiting(c)),
        ...action.page.rows,
        ...kept.filter(isWaiting),
      ];
      const shown = action.askedWithPosted.filter(
        (id) => waiting.has(id) && served(comments, id),
      ).length;
      return {
        ...state,
        comments,
        posted,
        count: action.summary.comments,
        nextPage: nextPageOf(action.page, shown),
        loadingMore: false,
        error: null,
      };
    }
    case "failed":
      return {
        ...state,
        status: state.status === "loading" ? "error" : state.status,
        loadingMore: false,
        error: action.message,
      };
    case "inserted":
      return {
        ...state,
        comments: [...state.comments, action.comment],
        posted:
          action.comment.parentId === null && state.nextPage !== null
            ? [...state.posted, action.comment.id]
            : state.posted,
        count: state.count + 1,
        error: null,
      };
    case "replaced":
      return { ...state, comments: mapOne(state.comments, action.id, () => action.comment) };
    case "removed":
      // Mark rather than delete: a root with replies must stay as a placeholder,
      // and groupComments decides whether it is still shown.
      return {
        ...state,
        count: state.comments.some((c) => c.id === action.id && c.status !== "removed")
          ? Math.max(state.count - 1, 0)
          : state.count,
        comments: mapOne(state.comments, action.id, (c) => ({
          ...c,
          status: "removed",
          body: null,
          removedBy: action.by,
        })),
      };
    case "reacted":
      return {
        ...state,
        comments: mapOne(state.comments, action.id, (c) => ({
          ...c,
          reactions: action.reactions,
          viewerReaction: action.viewerReaction,
        })),
      };
    case "restored":
      return { ...state, comments: action.comments, count: action.count };
  }
}

export interface CommentNode {
  comment: CommentView;
  replies: CommentView[];
}

/**
 * Roots with their replies. Mirrors the server's placeholder rule so an
 * optimistic removal behaves the same before the next fetch: a removed root
 * survives only while a visible reply hangs off it, and a removed reply is
 * never shown, because replies nest one level and hold nothing in place.
 */
export function groupComments(comments: CommentView[]): CommentNode[] {
  const roots = comments.filter((c) => c.parentId === null);
  const rootIds = new Set(roots.map((r) => r.id));
  const byParent = new Map<string, CommentView[]>();
  for (const c of comments) {
    if (c.parentId === null || c.status === "removed" || !rootIds.has(c.parentId)) {
      continue;
    }
    byParent.set(c.parentId, [...(byParent.get(c.parentId) ?? []), c]);
  }
  return roots
    .filter((c) => c.status !== "removed" || (byParent.get(c.id)?.length ?? 0) > 0)
    .map((comment) => ({ comment, replies: byParent.get(comment.id) ?? [] }));
}

export function splitThread(
  nodes: CommentNode[],
  posted: string[],
): { loaded: CommentNode[]; posted: CommentNode[] } {
  const waiting = new Set(posted);
  return {
    loaded: nodes.filter((node) => !waiting.has(node.comment.id)),
    posted: nodes.filter((node) => waiting.has(node.comment.id)),
  };
}

export interface CommentPermissions {
  canReply: boolean;
  canReact: boolean;
  canEdit: boolean;
  canRemove: boolean;
  canReport: boolean;
}

/**
 * What this comment offers this reader. An author may still withdraw their own
 * comment once it is removed from view for everyone else.
 */
export function permissions(
  config: CommentsConfig,
  comment: CommentView,
  orgUserId: string,
): CommentPermissions {
  const open = config.enabled;
  const live = comment.status !== "removed";
  const isOwn = comment.author.id === orgUserId;
  return {
    canReply:
      open && config.threaded && comment.parentId === null && comment.status === "published",
    canReact: open && config.reactions && live,
    canEdit: open && live && isOwn,
    canRemove: live && isOwn,
    canReport: open && live && !isOwn,
  };
}

/** Whether the composer is offered at all. */
export function canPost(config: CommentsConfig): boolean {
  return config.enabled;
}
