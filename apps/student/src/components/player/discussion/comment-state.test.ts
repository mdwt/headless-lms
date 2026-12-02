import { describe, it, expect } from "vitest";
import type { ActivityCommentsPage, CommentListItem, CommentsConfig } from "@/lib/api/types";
import {
  COMMENTS_PAGE_SIZE,
  groupComments,
  hasMore,
  initialCommentsState,
  permissions,
  commentsReducer,
} from "./comment-state";

const author = {
  id: "orm_a",
  firstName: "Ana",
  lastName: "Diaz",
  displayName: null,
  headline: null,
  image: null,
  imageAssetId: null,
  team: false,
  roleName: null,
};
const instructor = {
  id: "orm_s",
  firstName: "Sarah",
  lastName: "Chen",
  displayName: null,
  headline: null,
  image: null,
  imageAssetId: null,
  team: true,
  roleName: "Instructor",
};

const ME = "orm_me";

function comment(over: Partial<CommentListItem> = {}): CommentListItem {
  return {
    id: "cmt_1",
    parentId: null,
    activity: { id: "act_1", title: "Greetings", courseId: "crs_1", courseTitle: "Spanish Basics" },
    post: null,
    author,
    authorEmail: "sarah@example.com",
    body: "hello",
    status: "published",
    removedBy: null,
    reactions: {},
    viewerReaction: null,
    mentions: [],
    createdAt: "2026-07-27T00:00:00.000Z",
    updatedAt: "2026-07-27T00:00:00.000Z",
    ...over,
  };
}

/** Written by the reader the permission tests are asking about. */
function mine(over: Partial<CommentListItem> = {}): CommentListItem {
  return comment({ author: { ...author, id: ME }, ...over });
}

const open: CommentsConfig = {
  enabled: true,
  threaded: true,
  requireReview: false,
  reactions: true,
};

function pageOf(
  rows: CommentListItem[],
  over: Partial<ActivityCommentsPage> = {},
): ActivityCommentsPage {
  return {
    rows,
    total: rows.filter((row) => row.parentId === null).length,
    page: 1,
    pageSize: COMMENTS_PAGE_SIZE,
    config: open,
    ...over,
  };
}

describe("groupComments", () => {
  it("nests replies under their root, one level deep", () => {
    const root = comment({ id: "r1" });
    const reply = comment({ id: "p1", parentId: "r1" });
    const nodes = groupComments([root, reply]);
    expect(nodes).toHaveLength(1);
    expect(nodes[0]?.comment.id).toBe("r1");
    expect(nodes[0]?.replies.map((r) => r.id)).toEqual(["p1"]);
  });

  it("renders the rows the server served as they come, a removed root included", () => {
    const root = comment({ id: "r1", status: "removed", body: null, removedBy: instructor });
    const reply = comment({ id: "p1", parentId: "r1" });
    const nodes = groupComments([root, reply]);
    expect(nodes.map((node) => [node.comment.id, node.replies.map((r) => r.id)])).toEqual([
      ["r1", ["p1"]],
    ]);
  });
});

describe("permissions", () => {
  it("offers reply, react, edit and remove when comments are open", () => {
    const p = permissions(open, mine(), ME);
    expect(p).toMatchObject({
      canReply: true,
      canReact: true,
      canEdit: true,
      canRemove: true,
      canReport: false,
    });
  });

  it("offers report on someone else's comment, never on your own", () => {
    expect(permissions(open, comment(), ME).canReport).toBe(true);
    expect(permissions(open, mine(), ME).canReport).toBe(false);
  });

  it("closes every action when comments are off for the activity", () => {
    const off: CommentsConfig = { ...open, enabled: false };
    const p = permissions(off, comment(), ME);
    expect(p.canReport).toBe(false);
    expect(p.canReply).toBe(false);
    expect(p.canReact).toBe(false);
    expect(permissions(off, mine(), ME).canEdit).toBe(false);
  });

  it("lets an author still remove their own comment when comments are off", () => {
    const off: CommentsConfig = { ...open, enabled: false };
    expect(permissions(off, mine(), ME).canRemove).toBe(true);
  });

  it("refuses replies to a reply and to a pending comment", () => {
    expect(permissions(open, comment({ parentId: "r1" }), ME).canReply).toBe(false);
    expect(permissions(open, comment({ status: "pending" }), ME).canReply).toBe(false);
  });

  it("offers no reactions when the course disables them", () => {
    expect(permissions({ ...open, reactions: false }, comment(), ME).canReact).toBe(false);
  });
});

describe("commentsReducer", () => {
  it("marks comments off when they are disabled for this activity", () => {
    const next = commentsReducer(initialCommentsState, {
      kind: "loaded",
      view: pageOf([], { config: { ...open, enabled: false } }),
    });
    expect(next.status).toBe("off");
  });

  it("appends an inserted comment and replaces it once the server answers", () => {
    const loaded = commentsReducer(initialCommentsState, {
      kind: "loaded",
      view: pageOf([]),
    });
    const optimistic = commentsReducer(loaded, {
      kind: "inserted",
      comment: mine({ id: "temp_1" }),
    });
    expect(optimistic.comments.map((c) => c.id)).toEqual(["temp_1"]);

    const confirmed = commentsReducer(optimistic, {
      kind: "replaced",
      id: "temp_1",
      comment: mine({ id: "cmt_9" }),
    });
    expect(confirmed.comments.map((c) => c.id)).toEqual(["cmt_9"]);
  });

  it("counts a posted top-level comment in the total and a reply not", () => {
    const loaded = commentsReducer(initialCommentsState, {
      kind: "loaded",
      view: pageOf([comment({ id: "first" })], { total: 1 }),
    });
    const posted = commentsReducer(loaded, { kind: "inserted", comment: mine({ id: "top" }) });
    expect(posted.total).toBe(2);
    const replied = commentsReducer(posted, {
      kind: "inserted",
      comment: mine({ id: "reply", parentId: "first" }),
    });
    expect(replied.total).toBe(2);
  });

  it("replaces the comments with the pages read again after a removal", () => {
    const loaded = commentsReducer(initialCommentsState, {
      kind: "loaded",
      view: pageOf([mine({ id: "r1" }), comment({ id: "r2" })]),
    });
    const next = commentsReducer(loaded, {
      kind: "reloaded",
      views: [pageOf([comment({ id: "r2" })])],
    });
    expect(next.comments.map((c) => c.id)).toEqual(["r2"]);
    expect(next).toMatchObject({ status: "ready", page: 1, total: 1, error: null });
  });

  it("takes the comment the server answers a reaction with, counts included", () => {
    const loaded = commentsReducer(initialCommentsState, {
      kind: "loaded",
      view: pageOf([comment({ id: "r1" }), comment({ id: "r2" })]),
    });
    const next = commentsReducer(loaded, {
      kind: "replaced",
      id: "r1",
      comment: comment({ id: "r1", reactions: { "👍": 4 }, viewerReaction: "👍" }),
    });
    expect(next.comments[0]).toMatchObject({ reactions: { "👍": 4 }, viewerReaction: "👍" });
    expect(next.comments[1]).toMatchObject({ reactions: {}, viewerReaction: null });
  });

  it("appends the next page and skips a comment already on screen", () => {
    const first = Array.from({ length: COMMENTS_PAGE_SIZE }, (_, i) => comment({ id: `r${i}` }));
    const loaded = commentsReducer(initialCommentsState, {
      kind: "loaded",
      view: pageOf(first, { total: COMMENTS_PAGE_SIZE + 2 }),
    });
    expect(hasMore(loaded)).toBe(true);

    const posted = commentsReducer(loaded, { kind: "inserted", comment: mine({ id: "mine" }) });
    const next = commentsReducer(posted, {
      kind: "appended",
      view: pageOf([comment({ id: "last" }), mine({ id: "mine" })], {
        page: 2,
        total: COMMENTS_PAGE_SIZE + 2,
      }),
    });
    expect(next.comments.map((c) => c.id).slice(-2)).toEqual(["mine", "last"]);
    expect(next.comments).toHaveLength(COMMENTS_PAGE_SIZE + 2);
    expect(hasMore(next)).toBe(false);
  });

  it("records a failure without discarding what is already on screen", () => {
    const loaded = commentsReducer(initialCommentsState, {
      kind: "loaded",
      view: pageOf([comment({ id: "r1" })]),
    });
    const failed = commentsReducer(loaded, { kind: "failed", message: "offline" });
    expect(failed.error).toBe("offline");
    expect(failed.comments).toHaveLength(1);
    // A failed mutation on already-ready comments must not knock them back to
    // "error" — comments stay on screen, just with an error message set.
    expect(failed.status).toBe("ready");
  });

  it("moves to error status when the initial load itself fails", () => {
    const failed = commentsReducer(initialCommentsState, { kind: "failed", message: "offline" });
    expect(failed.status).toBe("error");
  });
});
