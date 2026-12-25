// Everything about an activity's comments that is not React: grouping,
// permissions and the state transitions. Kept separate so the rules are
// testable without a renderer, the way lib/video-tracking.ts is.
import type { ActivityCommentsPage, CommentsConfig, CommentListItem } from "@/lib/api/types";

export const COMMENTS_PAGE_SIZE = 20;

export type CommentsStatus = "loading" | "ready" | "error" | "off";

export interface CommentsPanelState {
  status: CommentsStatus;
  config: CommentsConfig | null;
  comments: CommentListItem[];
  page: number;
  total: number;
  /** Set by a failed mutation; the comments stay on screen. */
  error: string | null;
}

export const initialCommentsState: CommentsPanelState = {
  status: "loading",
  config: null,
  comments: [],
  page: 0,
  total: 0,
  error: null,
};

export type CommentsAction =
  | { kind: "loading" }
  | { kind: "loaded"; view: ActivityCommentsPage }
  | { kind: "appended"; view: ActivityCommentsPage }
  | { kind: "failed"; message: string }
  | { kind: "inserted"; comment: CommentListItem }
  | { kind: "replaced"; id: string; comment: CommentListItem }
  | { kind: "reloaded"; views: ActivityCommentsPage[] };

function mapOne(
  comments: CommentListItem[],
  id: string,
  fn: (c: CommentListItem) => CommentListItem,
): CommentListItem[] {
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
      const { config, rows, page, total } = action.view;
      // Disabled for the course and hidden on the activity look the same to a
      // reader: the section renders nothing at all, not an empty state.
      const off = !config.enabled;
      return { status: off ? "off" : "ready", config, comments: rows, page, total, error: null };
    }
    case "appended": {
      const shown = new Set(state.comments.map((c) => c.id));
      return {
        ...state,
        comments: [...state.comments, ...action.view.rows.filter((c) => !shown.has(c.id))],
        page: action.view.page,
        total: action.view.total,
        error: null,
      };
    }
    case "failed":
      return {
        ...state,
        status: state.status === "loading" ? "error" : state.status,
        error: action.message,
      };
    case "inserted":
      return {
        ...state,
        comments: [...state.comments, action.comment],
        total: action.comment.parentId === null ? state.total + 1 : state.total,
        error: null,
      };
    case "replaced":
      return { ...state, comments: mapOne(state.comments, action.id, () => action.comment) };
    case "reloaded": {
      const last = action.views.at(-1);
      if (!last) return state;
      const seen = new Set<string>();
      const comments = action.views
        .flatMap((view) => view.rows)
        .filter((c) => !seen.has(c.id) && seen.add(c.id));
      return {
        status: last.config.enabled ? "ready" : "off",
        config: last.config,
        comments,
        page: last.page,
        total: last.total,
        error: null,
      };
    }
  }
}

export interface CommentNode {
  comment: CommentListItem;
  replies: CommentListItem[];
}

export function groupComments(comments: CommentListItem[]): CommentNode[] {
  const byParent = new Map<string, CommentListItem[]>();
  for (const c of comments) {
    if (c.parentId !== null) {
      byParent.set(c.parentId, [...(byParent.get(c.parentId) ?? []), c]);
    }
  }
  return comments
    .filter((c) => c.parentId === null)
    .map((comment) => ({ comment, replies: byParent.get(comment.id) ?? [] }));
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
  comment: CommentListItem,
  orgUserId: string,
): CommentPermissions {
  const open = config.enabled;
  const live = comment.status !== "removed";
  const isOwn = comment.author?.id === orgUserId;
  return {
    canReply:
      open && config.threaded && comment.parentId === null && comment.status === "published",
    canReact: open && config.reactions && live,
    canEdit: open && live && isOwn,
    canRemove: live && isOwn,
    canReport: open && live && !isOwn,
  };
}

export function hasMore(state: Pick<CommentsPanelState, "page" | "total">): boolean {
  return state.page * COMMENTS_PAGE_SIZE < state.total;
}

/** Whether the composer is offered at all. */
export function canPost(config: CommentsConfig): boolean {
  return config.enabled;
}
