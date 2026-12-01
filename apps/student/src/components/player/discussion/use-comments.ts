"use client";

// Fetch and mutate one activity's comments. All state transitions go through
// the reducer in ./comment-state so the rules stay testable; this file owns
// only the network calls and the request-ordering guard.
import { useCallback, useEffect, useReducer, useRef } from "react";
import { Discussion } from "@headless-lms/sdk";
import type { CommentListItem, ReactionEmoji } from "@/lib/api/types";

import { ensureClientSdk } from "@/lib/api/client-sdk";
import {
  COMMENTS_PAGE_SIZE,
  initialCommentsState,
  commentsReducer,
  type CommentsPanelState,
} from "./comment-state";

function message(err: unknown): string {
  return err instanceof Error && err.message ? err.message : "Something went wrong";
}

export interface UseComments extends CommentsPanelState {
  loadMore: () => Promise<void>;
  post: (body: string, parentId: string | null) => Promise<void>;
  edit: (id: string, body: string) => Promise<void>;
  remove: (id: string) => Promise<void>;
  react: (id: string, emoji: ReactionEmoji | null) => Promise<void>;
  report: (id: string, reason: string) => Promise<void>;
}

export function useComments(activityId: string): UseComments {
  const [state, dispatch] = useReducer(commentsReducer, initialCommentsState);
  // Guards a response for a lesson the reader has already left.
  const current = useRef(activityId);

  useEffect(() => {
    if (!activityId) return;
    current.current = activityId;
    ensureClientSdk();
    dispatch({ kind: "loading" });
    let cancelled = false;
    void Discussion.listActivityComments({ activityId, page: 1, pageSize: COMMENTS_PAGE_SIZE })
      .then((view) => {
        if (cancelled || current.current !== activityId) return;
        dispatch({ kind: "loaded", view });
      })
      .catch((err: unknown) => {
        if (cancelled || current.current !== activityId) return;
        dispatch({ kind: "failed", message: message(err) });
      });
    return () => {
      cancelled = true;
    };
  }, [activityId]);

  const nextPage = state.page + 1;
  const loadMore = useCallback(async () => {
    ensureClientSdk();
    try {
      const view = await Discussion.listActivityComments({
        activityId,
        page: nextPage,
        pageSize: COMMENTS_PAGE_SIZE,
      });
      if (current.current !== activityId) return;
      dispatch({ kind: "appended", view });
    } catch (err: unknown) {
      if (current.current !== activityId) return;
      dispatch({ kind: "failed", message: message(err) });
    }
  }, [activityId, nextPage]);

  // Not optimistic: the server decides whether a comment lands published or
  // pending, and guessing wrong would flash the wrong badge. The composer shows
  // its own busy state while this runs, so the wait is visible. Rethrows on
  // failure so the composer can tell success from failure and keep the draft.
  const post = useCallback(
    async (body: string, parentId: string | null) => {
      ensureClientSdk();
      try {
        const comment = await Discussion.createActivityComment({ activityId, body, parentId });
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

  const loadedPages = state.page;
  const remove = useCallback(
    async (id: string) => {
      ensureClientSdk();
      try {
        await Discussion.removeComment({ commentId: id });
        const views = await Promise.all(
          Array.from({ length: Math.max(loadedPages, 1) }, (_, index) =>
            Discussion.listActivityComments({
              activityId,
              page: index + 1,
              pageSize: COMMENTS_PAGE_SIZE,
            }),
          ),
        );
        if (current.current !== activityId) return;
        dispatch({ kind: "reloaded", views });
      } catch (err: unknown) {
        dispatch({ kind: "failed", message: message(err) });
      }
    },
    [activityId, loadedPages],
  );

  // Not optimistic: the server returns the comment with the authoritative
  // counts, so guessing them here only risks disagreeing with what comes back.
  const react = useCallback(async (id: string, emoji: ReactionEmoji | null) => {
    ensureClientSdk();
    try {
      const comment = emoji
        ? await Discussion.setCommentReaction({ commentId: id, emoji })
        : await Discussion.clearCommentReaction({ commentId: id });
      dispatch({ kind: "replaced", id, comment });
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
      await Discussion.flagComment({ commentId: id, reason });
    } catch (err: unknown) {
      dispatch({ kind: "failed", message: message(err) });
      throw err;
    }
  }, []);

  return { ...state, loadMore, post, edit, remove, react, report };
}

export type { CommentListItem };
