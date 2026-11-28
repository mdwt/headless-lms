import { describe, it, expect } from "vitest";
import type { ActivityCommentsPage, CommentView, CommentsConfig } from "@/lib/api/types";
import {
  groupComments,
  initialCommentsState,
  permissions,
  commentsReducer,
  splitThread,
  type CommentsPanelState,
} from "./comment-state";

const author = {
  id: "orm_a",
  firstName: "Ana",
  lastName: "Diaz",
  displayName: null,
  headline: null,
  image: null,
  imageAssetId: null,
  imageUrl: null,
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
  imageUrl: null,
  team: true,
  roleName: "Instructor",
};

const ME = "orm_me";

function comment(over: Partial<CommentView> = {}): CommentView {
  return {
    id: "cmt_1",
    activityId: "act_1",
    postId: null,
    communityId: null,
    parentId: null,
    author,
    body: "hello",
    status: "published",
    removedBy: null,
    reactions: {},
    mentions: [],
    createdAt: "2026-07-27T00:00:00.000Z",
    updatedAt: "2026-07-27T00:00:00.000Z",
    ...over,
  };
}

/** Written by the reader the permission tests are asking about. */
function mine(over: Partial<CommentView> = {}): CommentView {
  return comment({ author: { ...author, id: ME }, ...over });
}

const open: CommentsConfig = {
  enabled: true,
  threaded: true,
  requireReview: false,
  reactions: true,
};

describe("groupComments", () => {
  it("nests replies under their root, one level deep", () => {
    const root = comment({ id: "r1" });
    const reply = comment({ id: "p1", parentId: "r1" });
    const nodes = groupComments([root, reply]);
    expect(nodes).toHaveLength(1);
    expect(nodes[0]?.comment.id).toBe("r1");
    expect(nodes[0]?.replies.map((r) => r.id)).toEqual(["p1"]);
  });

  it("keeps a removed root that still has a visible reply", () => {
    const root = comment({ id: "r1", status: "removed", body: null, removedBy: instructor });
    const reply = comment({ id: "p1", parentId: "r1" });
    expect(groupComments([root, reply])).toHaveLength(1);
  });

  it("drops a removed root with no visible replies", () => {
    const root = comment({ id: "r1", status: "removed", body: null, removedBy: instructor });
    expect(groupComments([root])).toHaveLength(0);
  });

  it("never renders a removed reply", () => {
    const root = comment({ id: "r1" });
    const reply = comment({ id: "p1", parentId: "r1", status: "removed", body: null });
    expect(groupComments([root, reply])[0]?.replies).toHaveLength(0);
  });

  it("drops a reply whose root is gone", () => {
    expect(groupComments([comment({ id: "p1", parentId: "missing" })])).toHaveLength(0);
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

function pageOf(rows: CommentView[], page = 1, total = rows.length): ActivityCommentsPage {
  return { rows, total, page, pageSize: 20 };
}

describe("commentsReducer", () => {
  it("marks comments off when they are disabled for this activity", () => {
    const next = commentsReducer(initialCommentsState, {
      kind: "loaded",
      config: { ...open, enabled: false },
      summary: { comments: 0 },
      page: pageOf([]),
    });
    expect(next.status).toBe("off");
  });

  it("appends an inserted comment and replaces it once the server answers", () => {
    const loaded = commentsReducer(initialCommentsState, {
      kind: "loaded",
      config: open,
      summary: { comments: 0 },
      page: pageOf([]),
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

  it("marks a removal locally rather than deleting the row", () => {
    const loaded = commentsReducer(initialCommentsState, {
      kind: "loaded",
      config: open,
      summary: { comments: 0 },
      page: pageOf([mine({ id: "r1" })]),
    });
    const next = commentsReducer(loaded, { kind: "removed", id: "r1", by: author });
    expect(next.comments[0]?.status).toBe("removed");
    expect(next.comments[0]?.body).toBeNull();
    expect(next.comments[0]?.removedBy).toEqual(author);
  });

  it("takes the server's counts verbatim rather than computing them", () => {
    const loaded = commentsReducer(initialCommentsState, {
      kind: "loaded",
      config: open,
      summary: { comments: 0 },
      page: pageOf([comment({ id: "r1" })]),
    });
    const on = commentsReducer(loaded, {
      kind: "reacted",
      id: "r1",
      reactions: { like: 4 },
      viewerReaction: "like",
    });
    expect(on.comments[0]?.reactions).toEqual({ like: 4 });
    expect(on.comments[0]?.viewerReaction).toBe("like");

    const off = commentsReducer(on, { kind: "reacted", id: "r1", reactions: { like: 3 } });
    expect(off.comments[0]?.reactions).toEqual({ like: 3 });
    expect(off.comments[0]?.viewerReaction).toBeUndefined();
  });

  it("leaves other comments untouched when one is reacted to", () => {
    const loaded = commentsReducer(initialCommentsState, {
      kind: "loaded",
      config: open,
      summary: { comments: 0 },
      page: pageOf([comment({ id: "r1" }), comment({ id: "r2" })]),
    });
    const next = commentsReducer(loaded, {
      kind: "reacted",
      id: "r1",
      reactions: { like: 1 },
      viewerReaction: "like",
    });
    expect(next.comments[1]?.reactions).toEqual({});
    expect(next.comments[1]?.viewerReaction).toBeUndefined();
  });

  it("starts the count from the summary and keeps it with posts and removals", () => {
    const seeded = [comment({ id: "r1" }), comment({ id: "r2" })];
    const loaded = commentsReducer(initialCommentsState, {
      kind: "loaded",
      config: open,
      summary: { comments: 40 },
      page: pageOf(seeded, 1, 30),
    });
    expect(loaded.count).toBe(40);
    const posted = commentsReducer(loaded, { kind: "inserted", comment: mine({ id: "c9" }) });
    expect(posted.count).toBe(41);
    const removed = commentsReducer(posted, { kind: "removed", id: "r1", by: author });
    expect(removed.count).toBe(40);
    const again = commentsReducer(removed, { kind: "removed", id: "r1", by: author });
    expect(again.count).toBe(40);
  });

  it("restores a snapshot on rollback", () => {
    const seeded = [comment({ id: "r1" })];
    const loaded = commentsReducer(initialCommentsState, {
      kind: "loaded",
      config: open,
      summary: { comments: 0 },
      page: pageOf(seeded),
    });
    const optimistic = commentsReducer(loaded, {
      kind: "inserted",
      comment: comment({ id: "temp_1" }),
    });
    const rolled = commentsReducer(optimistic, { kind: "restored", comments: seeded, count: 0 });
    expect(rolled.comments.map((c) => c.id)).toEqual(["r1"]);
    expect(rolled.count).toBe(0);
  });

  it("records a failure without discarding what is already on screen", () => {
    const loaded = commentsReducer(initialCommentsState, {
      kind: "loaded",
      config: open,
      summary: { comments: 0 },
      page: pageOf([comment({ id: "r1" })]),
    });
    const failed = commentsReducer(loaded, { kind: "failed", message: "offline" });
    expect(failed.error).toBe("offline");
    expect(failed.comments).toHaveLength(1);
    // A failed mutation on already-ready comments must not knock them back to
    // "error" — comments stay on screen, just with an error message set.
    expect(failed.status).toBe("ready");
  });

  it("offers the next page while top-level comments remain", () => {
    const loaded = commentsReducer(initialCommentsState, {
      kind: "loaded",
      config: open,
      summary: { comments: 0 },
      page: pageOf([comment({ id: "r1" })], 1, 21),
    });
    expect(loaded.nextPage).toBe(2);
    const loading = commentsReducer(loaded, { kind: "loadingMore" });
    expect(loading.loadingMore).toBe(true);
    const more = commentsReducer(loading, {
      kind: "more",
      askedWithPosted: loading.posted,
      summary: { comments: 21 },
      page: pageOf([comment({ id: "r1" }), comment({ id: "r2" })], 2, 21),
    });
    expect(more.comments.map((c) => c.id)).toEqual(["r1", "r2"]);
    expect(more.nextPage).toBeNull();
    expect(more.loadingMore).toBe(false);
  });

  it("offers no next page once every top-level comment is loaded", () => {
    const loaded = commentsReducer(initialCommentsState, {
      kind: "loaded",
      config: open,
      summary: { comments: 0 },
      page: pageOf([comment({ id: "r1" })]),
    });
    expect(loaded.nextPage).toBeNull();
  });

  function visible(state: CommentsPanelState) {
    const { loaded, posted } = splitThread(groupComments(state.comments), state.posted);
    return [...loaded, ...posted].flatMap((node) => [
      node.comment.id,
      ...node.replies.map((reply) => reply.id),
    ]);
  }

  function readable(state: CommentsPanelState) {
    return groupComments(state.comments).reduce(
      (n, node) => n + (node.comment.status === "removed" ? 0 : 1) + node.replies.length,
      0,
    );
  }

  it("keeps a comment posted while pages remain after the comments still to load", () => {
    const loaded = commentsReducer(initialCommentsState, {
      kind: "loaded",
      config: open,
      summary: { comments: 3 },
      page: { rows: [comment({ id: "r1" })], total: 3, page: 1, pageSize: 1 },
    });
    const posted = commentsReducer(loaded, { kind: "inserted", comment: mine({ id: "n1" }) });
    expect(posted.posted).toEqual(["n1"]);
    expect(splitThread(groupComments(posted.comments), posted.posted).posted).toHaveLength(1);

    const second = commentsReducer(posted, {
      kind: "more",
      askedWithPosted: posted.posted,
      summary: { comments: 4 },
      page: { rows: [comment({ id: "r2" })], total: 4, page: 2, pageSize: 1 },
    });
    expect(visible(second)).toEqual(["r1", "r2", "n1"]);
    expect(second.posted).toEqual(["n1"]);
    expect(second.nextPage).toBe(3);

    const third = commentsReducer(second, {
      kind: "more",
      askedWithPosted: second.posted,
      summary: { comments: 4 },
      page: { rows: [comment({ id: "r3" })], total: 4, page: 3, pageSize: 1 },
    });
    expect(visible(third)).toEqual(["r1", "r2", "r3", "n1"]);

    const last = commentsReducer(third, {
      kind: "more",
      askedWithPosted: third.posted,
      summary: { comments: 4 },
      page: { rows: [mine({ id: "n1" })], total: 4, page: 4, pageSize: 1 },
    });
    expect(visible(last)).toEqual(["r1", "r2", "r3", "n1"]);
    expect(last.posted).toEqual([]);
    expect(last.nextPage).toBeNull();
  });

  it("offers no further page when only the reader's own comments, already shown, remain", () => {
    const loaded = commentsReducer(initialCommentsState, {
      kind: "loaded",
      config: open,
      summary: { comments: 40 },
      page: { rows: [comment({ id: "r1" })], total: 40, page: 1, pageSize: 20 },
    });
    const posted = commentsReducer(loaded, { kind: "inserted", comment: mine({ id: "n1" }) });
    expect(posted.nextPage).toBe(2);
    const last = commentsReducer(posted, {
      kind: "more",
      askedWithPosted: posted.posted,
      summary: { comments: 41 },
      page: { rows: [comment({ id: "r21" })], total: 41, page: 2, pageSize: 20 },
    });
    expect(last.nextPage).toBeNull();
    expect(last.posted).toEqual(["n1"]);
    expect(visible(last)).toEqual(["r1", "r21", "n1"]);
  });

  it("still offers the next page when others commented after the reader", () => {
    const loaded = commentsReducer(initialCommentsState, {
      kind: "loaded",
      config: open,
      summary: { comments: 40 },
      page: { rows: [comment({ id: "r1" })], total: 40, page: 1, pageSize: 20 },
    });
    const posted = commentsReducer(loaded, { kind: "inserted", comment: mine({ id: "n1" }) });
    const second = commentsReducer(posted, {
      kind: "more",
      askedWithPosted: posted.posted,
      summary: { comments: 42 },
      page: { rows: [comment({ id: "r21" })], total: 42, page: 2, pageSize: 20 },
    });
    expect(second.nextPage).toBe(3);
  });

  it("does not take a comment posted while a page loads off a count read before it", () => {
    const loaded = commentsReducer(initialCommentsState, {
      kind: "loaded",
      config: open,
      summary: { comments: 60 },
      page: { rows: [comment({ id: "r1" })], total: 41, page: 1, pageSize: 20 },
    });
    const posted = commentsReducer(loaded, { kind: "inserted", comment: mine({ id: "n1" }) });
    const second = commentsReducer(posted, {
      kind: "more",
      askedWithPosted: loaded.posted,
      summary: { comments: 60 },
      page: { rows: [comment({ id: "r21" })], total: 41, page: 2, pageSize: 20 },
    });
    expect(second.nextPage).toBe(3);
  });

  it("does not count the reader's removed comment as one still to load", () => {
    const loaded = commentsReducer(initialCommentsState, {
      kind: "loaded",
      config: open,
      summary: { comments: 40 },
      page: { rows: [comment({ id: "r1" })], total: 40, page: 1, pageSize: 20 },
    });
    const posted = commentsReducer(loaded, { kind: "inserted", comment: mine({ id: "n1" }) });
    const removed = commentsReducer(posted, { kind: "removed", id: "n1", by: author });
    const last = commentsReducer(removed, {
      kind: "more",
      askedWithPosted: removed.posted,
      summary: { comments: 40 },
      page: { rows: [comment({ id: "r21" })], total: 40, page: 2, pageSize: 20 },
    });
    expect(last.nextPage).toBeNull();
  });

  it("keeps replies to a waiting comment with it when an older page arrives", () => {
    const loaded = commentsReducer(initialCommentsState, {
      kind: "loaded",
      config: open,
      summary: { comments: 2 },
      page: { rows: [comment({ id: "r1" })], total: 2, page: 1, pageSize: 1 },
    });
    const root = commentsReducer(loaded, { kind: "inserted", comment: mine({ id: "n1" }) });
    const reply = commentsReducer(root, {
      kind: "inserted",
      comment: mine({ id: "n2", parentId: "n1" }),
    });
    expect(reply.posted).toEqual(["n1"]);
    const more = commentsReducer(reply, {
      kind: "more",
      askedWithPosted: reply.posted,
      summary: { comments: 4 },
      page: { rows: [comment({ id: "r2" })], total: 3, page: 2, pageSize: 1 },
    });
    expect(more.comments.map((c) => c.id)).toEqual(["r1", "r2", "n1", "n2"]);
    expect(
      groupComments(more.comments)
        .at(-1)
        ?.replies.map((r) => r.id),
    ).toEqual(["n2"]);
  });

  it("appends a comment posted once every page is loaded, and a reply under its root", () => {
    const loaded = commentsReducer(initialCommentsState, {
      kind: "loaded",
      config: open,
      summary: { comments: 1 },
      page: pageOf([comment({ id: "r1" })]),
    });
    const root = commentsReducer(loaded, { kind: "inserted", comment: mine({ id: "n1" }) });
    const reply = commentsReducer(root, {
      kind: "inserted",
      comment: mine({ id: "n2", parentId: "r1" }),
    });
    expect(reply.posted).toEqual([]);
    expect(visible(reply)).toEqual(["r1", "n2", "n1"]);
  });

  it("takes the server's copy and place for a comment a later page repeats", () => {
    const loaded = commentsReducer(initialCommentsState, {
      kind: "loaded",
      config: open,
      summary: { comments: 3 },
      page: {
        rows: [comment({ id: "r1" }), comment({ id: "r2" })],
        total: 3,
        page: 1,
        pageSize: 2,
      },
    });
    const more = commentsReducer(loaded, {
      kind: "more",
      askedWithPosted: loaded.posted,
      summary: { comments: 3 },
      page: {
        rows: [comment({ id: "r2", body: "edited" }), comment({ id: "r3" })],
        total: 3,
        page: 2,
        pageSize: 2,
      },
    });
    expect(more.comments.map((c) => c.id)).toEqual(["r1", "r2", "r3"]);
    expect(more.comments[1]?.body).toBe("edited");
  });

  it("refreshes the count from the summary read with each further page", () => {
    const loaded = commentsReducer(initialCommentsState, {
      kind: "loaded",
      config: open,
      summary: { comments: 2 },
      page: { rows: [comment({ id: "r1" })], total: 2, page: 1, pageSize: 1 },
    });
    const more = commentsReducer(loaded, {
      kind: "more",
      askedWithPosted: loaded.posted,
      summary: { comments: 3 },
      page: { rows: [comment({ id: "r2" })], total: 3, page: 2, pageSize: 1 },
    });
    expect(more.count).toBe(3);
  });

  it("counts readable comments and replies, never a removed one shown as a placeholder", () => {
    const rows = [
      comment({ id: "r1" }),
      comment({ id: "p1", parentId: "r1" }),
      mine({ id: "r2" }),
      comment({ id: "r3", status: "removed", body: null, removedBy: instructor }),
      comment({ id: "p3", parentId: "r3" }),
    ];
    const loaded = commentsReducer(initialCommentsState, {
      kind: "loaded",
      config: open,
      summary: { comments: 4 },
      page: pageOf(rows, 1, 3),
    });
    expect(loaded.count).toBe(readable(loaded));
    const removed = commentsReducer(loaded, { kind: "removed", id: "r1", by: author });
    expect(visible(removed)).toEqual(["r1", "p1", "r2", "r3", "p3"]);
    expect(removed.count).toBe(3);
    expect(removed.count).toBe(readable(removed));
  });

  it("moves to error status when the initial load itself fails", () => {
    const failed = commentsReducer(initialCommentsState, { kind: "failed", message: "offline" });
    expect(failed.status).toBe("error");
  });
});
