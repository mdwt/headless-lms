"use client";

// Fetch and mutate one activity's comments. All state transitions go through
// the reducer in ./comment-state so the rules stay testable; this file owns
// only the network calls and the request-ordering guard.
import { useCallback, useEffect, useReducer, useRef } from "react";
import { Discussion } from "@headless-lms/sdk";
import type { CommentAuthor, CommentView, ReactionEmoji } from "@/lib/api/types";

import { ensureClientSdk } from "@/lib/api/client-sdk";
import { initialCommentsState, commentsReducer, type CommentsPanelState } from "./comment-state";

function message(err: unknown): string {
  return err instanceof Error && err.message ? err.message : "Something went wrong";
}

export interface UseComments extends CommentsPanelState {
  loadMore: () => Promise<void>;
  post: (body: string, parentId: string | null) => Promise<void>;
  edit: (id: string, body: string) => Promise<void>;
  remove: (id: string, by: CommentAuthor) => Promise<void>;
  react: (id: string, emoji: ReactionEmoji | null) => Promise<void>;
  report: (id: string, reason: string) => Promise<void>;
}

export function useComments(activityId: string): UseComments {
  const [state, dispatch] = useReducer(commentsReducer, initialCommentsState);
  // Guards a response for a lesson the reader has already left.
  const current = useRef(activityId);
  // Mirrors state.comments every render so optimistic() can snapshot the
  // latest value at call time rather than a value closed over at the last
  // render — two optimistic calls issued before a render commits must not
  // share (and clobber each other via) the same rollback snapshot.
  const commentsRef = useRef(state.comments);
  const countRef = useRef(state.count);
  const postedRef = useRef(state.posted);
  useEffect(() => {
    commentsRef.current = state.comments;
    countRef.current = state.count;
    postedRef.current = state.posted;
  }, [state.comments, state.count, state.posted]);

  useEffect(() => {
    if (!activityId) return;
    current.current = activityId;
    ensureClientSdk();
    dispatch({ kind: "loading" });
    let cancelled = false;
    void Promise.all([
      Discussion.getActivityCommentSettings({ activityId }),
      Discussion.getActivityCommentSummary({ activityId }),
      Discussion.listActivityComments({ activityId }),
    ])
      .then(([config, summary, page]) => {
        if (cancelled || current.current !== activityId) return;
        dispatch({ kind: "loaded", config, summary, page });
      })
      .catch((err: unknown) => {
        if (cancelled || current.current !== activityId) return;
        dispatch({ kind: "failed", message: message(err) });
      });
    return () => {
      cancelled = true;
    };
  }, [activityId]);

  const nextPage = state.nextPage;
  const loadMore = useCallback(async () => {
    if (nextPage === null) return;
    ensureClientSdk();
    dispatch({ kind: "loadingMore" });
    const askedWithPosted = postedRef.current;
    try {
      const [summary, page] = await Promise.all([
        Discussion.getActivityCommentSummary({ activityId }),
        Discussion.listActivityComments({ activityId, page: nextPage }),
      ]);
      if (current.current !== activityId) return;
      dispatch({ kind: "more", summary, page, askedWithPosted });
    } catch (err: unknown) {
      if (current.current !== activityId) return;
      dispatch({ kind: "failed", message: message(err) });
    }
  }, [activityId, nextPage]);

  /** Apply locally, call the server, put the snapshot back if it refuses. */
  const optimistic = useCallback(async (apply: () => void, call: () => Promise<void>) => {
    const snapshot = commentsRef.current;
    const count = countRef.current;
    apply();
    try {
      await call();
    } catch (err: unknown) {
      dispatch({ kind: "restored", comments: snapshot, count });
      dispatch({ kind: "failed", message: message(err) });
    }
  }, []);

  // Not optimistic: the server decides whether a comment lands published or
  // pending, and guessing wrong would flash the wrong badge. The composer shows
  // its own busy state while this runs, so the wait is visible. Rethrows on
  // failure so the composer can tell success from failure and keep the draft.
  const post = useCallback(
    async (body: string, parentId: string | null) => {
      ensureClientSdk();
      try {
        const comment = await Discussion.postComment({ activityId, body, parentId });
        dispatch({ kind: "inserted", comment });
      } catch (err: unknown) {
        dispatch({ kind: "failed", message: message(err) });
        throw err;
      }
    },
    [activityId],
  );

  const edit = useCallback(async (id: string, body: string) => {
    ensureClientSdk();
    try {
      const comment = await Discussion.editComment({ commentId: id, body });
      dispatch({ kind: "replaced", id, comment });
    } catch (err: unknown) {
      dispatch({ kind: "failed", message: message(err) });
      throw err;
    }
  }, []);

  const remove = useCallback(
    (id: string, by: CommentAuthor) =>
      optimistic(
        () => dispatch({ kind: "removed", id, by }),
        async () => {
          ensureClientSdk();
          await Discussion.deleteComment({ commentId: id });
        },
      ),
    [optimistic],
  );

  // Not optimistic: the server returns the authoritative counts, so guessing
  // them here only risks disagreeing with what comes back.
  const react = useCallback(async (id: string, emoji: ReactionEmoji | null) => {
    ensureClientSdk();
    try {
      const state = emoji
        ? await Discussion.setCommentReaction({ commentId: id, emoji })
        : await Discussion.clearCommentReaction({ commentId: id });
      dispatch({ kind: "reacted", id, ...state });
    } catch (err: unknown) {
      dispatch({ kind: "failed", message: message(err) });
    }
  }, []);

  // Not optimistic: the reader needs to know the signal was actually recorded.
  // Rethrows so a caller can tell success from failure (e.g. only toast a
  // confirmation on success); callers must handle the rejection themselves.
  const report = useCallback(async (id: string, reason: string) => {
    ensureClientSdk();
    try {
      await Discussion.reportComment({ commentId: id, reason });
    } catch (err: unknown) {
      dispatch({ kind: "failed", message: message(err) });
      throw err;
    }
  }, []);

  return { ...state, loadMore, post, edit, remove, react, report };
}

export type { CommentView };
