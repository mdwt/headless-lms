"use client";

import { useState, useTransition, type ReactNode } from "react";
import { Check, Flag, Lock, LockOpen, ShieldCheck, Trash2, X } from "lucide-react";
import { toast } from "sonner";

import { NameAvatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatNumber, personLines, relativeTime } from "@/lib/format";
import type { ModerationItem, ModerationItemsPage, ModerationKind } from "@/lib/api/types";

import {
  dismissMessageFlagsAction,
  loadModerationItemsAction,
  moderateCommentAction,
  moderatePostAction,
  setChatLockedAction,
} from "../../../../actions";
import { MODERATION_PAGE_SIZE } from "../_lib/queue";

type Person = ModerationItem["person"];
type ItemOf<K extends ModerationKind> = Extract<ModerationItem, { kind: K }>;

export type ModerationCounts = Record<ModerationKind, number>;
type ModerationPages = Partial<Record<ModerationKind, ModerationItemsPage>>;

function nameOf(person: Person): string {
  return personLines(person, "Unknown person").name;
}

function reasonsOf(item: ModerationItem): string[] {
  return item.flags.map((flag) => flag.reason);
}

export function ModerationQueue({
  communityId,
  spaceNames,
  counts,
  pages,
}: {
  communityId: string;
  spaceNames: Record<string, string>;
  counts: ModerationCounts;
  pages: ModerationPages;
}) {
  const [server, setServer] = useState(pages);
  const [data, setData] = useState(pages);
  const [loading, startLoading] = useTransition();

  if (pages !== server) {
    setServer(pages);
    setData(pages);
  }

  function loadMore(kind: ModerationKind) {
    const current = data[kind];
    if (!current) return;
    startLoading(async () => {
      try {
        const next = await loadModerationItemsAction(communityId, kind, current.page + 1);
        setData((d) => ({ ...d, [kind]: { ...next, rows: [...current.rows, ...next.rows] } }));
      } catch (err) {
        toast.error("Couldn't load more", { description: (err as Error).message });
      }
    });
  }

  const spaceName = (spaceId: string) => spaceNames[spaceId] ?? "Space";
  const rowsOf = <K extends ModerationKind>(kind: K) => (data[kind]?.rows ?? []) as ItemOf<K>[];
  const section = (kind: ModerationKind) => ({
    count: counts[kind],
    remaining: Math.max(0, counts[kind] - (data[kind]?.rows.length ?? 0)),
    loading,
    onMore: () => loadMore(kind),
  });

  const pending = rowsOf("pending_post");
  const flaggedPosts = rowsOf("flagged_post");
  const flaggedComments = rowsOf("flagged_comment");
  const messages = rowsOf("flagged_message");

  if (pending.length + flaggedPosts.length + flaggedComments.length + messages.length === 0) {
    return (
      <div className="flex min-h-[40vh] flex-col items-center justify-center gap-4 rounded-xl border border-dashed border-line px-6 text-center">
        <ShieldCheck className="size-5 text-ink-3" aria-hidden />
        <div className="flex flex-col gap-1.5">
          <h2 className="text-base font-medium tracking-tight text-ink">Nothing to review</h2>
          <p className="max-w-[44ch] text-sm text-pretty text-ink-3">
            Posts waiting for review and anything members flag show up here.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-10">
      {pending.length > 0 && (
        <QueueSection
          title="Awaiting review"
          items={pending}
          {...section("pending_post")}
          render={(entry) => (
            <QueueItem
              key={entry.post.id}
              person={entry.person}
              meta={
                <>
                  <Badge variant="outline">{spaceName(entry.spaceId)}</Badge>
                  <span>{relativeTime(entry.createdAt)}</span>
                </>
              }
              title={entry.post.title}
              body={entry.post.body}
              actions={
                <ItemActions
                  actions={[
                    {
                      label: "Approve",
                      icon: <Check />,
                      variant: "primary",
                      done: "Post published",
                      run: () => moderatePostAction(communityId, entry.post.id, "approve"),
                    },
                    {
                      label: "Remove",
                      icon: <Trash2 />,
                      variant: "destructive",
                      done: "Post removed",
                      run: () => moderatePostAction(communityId, entry.post.id, "remove"),
                    },
                  ]}
                />
              }
            />
          )}
        />
      )}

      {flaggedPosts.length > 0 && (
        <QueueSection
          title="Flagged posts"
          items={flaggedPosts}
          {...section("flagged_post")}
          render={(entry) => (
            <QueueItem
              key={entry.post.id}
              flagged
              person={entry.person}
              meta={
                <>
                  <Badge variant="outline">{spaceName(entry.spaceId)}</Badge>
                  <span>{relativeTime(entry.post.createdAt)}</span>
                </>
              }
              flags={reasonsOf(entry)}
              title={entry.post.title}
              body={entry.post.body}
              actions={
                <ItemActions
                  actions={[
                    {
                      label: "Dismiss flags",
                      icon: <X />,
                      variant: "ghost",
                      done: "Flags dismissed",
                      run: () => moderatePostAction(communityId, entry.post.id, "dismiss"),
                    },
                    {
                      label: "Remove post",
                      icon: <Trash2 />,
                      variant: "destructive",
                      done: "Post removed",
                      run: () => moderatePostAction(communityId, entry.post.id, "remove"),
                    },
                  ]}
                />
              }
            />
          )}
        />
      )}

      {flaggedComments.length > 0 && (
        <QueueSection
          title="Flagged comments"
          items={flaggedComments}
          {...section("flagged_comment")}
          render={(entry) => (
            <QueueItem
              key={entry.comment.id}
              flagged
              person={entry.person}
              meta={<Badge variant="outline">{spaceName(entry.spaceId)}</Badge>}
              flags={reasonsOf(entry)}
              body={entry.comment.body}
              actions={
                <ItemActions
                  actions={[
                    {
                      label: "Dismiss flags",
                      icon: <X />,
                      variant: "ghost",
                      done: "Flags dismissed",
                      run: () => moderateCommentAction(communityId, entry.comment.id, "dismiss"),
                    },
                    {
                      label: "Remove comment",
                      icon: <Trash2 />,
                      variant: "destructive",
                      done: "Comment removed",
                      run: () => moderateCommentAction(communityId, entry.comment.id, "remove"),
                    },
                  ]}
                />
              }
            />
          )}
        />
      )}

      {messages.length > 0 && (
        <QueueSection
          title="Flagged messages"
          items={messages}
          {...section("flagged_message")}
          render={(entry) => (
            <MessageItem key={entry.message.id} communityId={communityId} entry={entry} />
          )}
        />
      )}
    </div>
  );
}

function MessageItem({
  communityId,
  entry,
}: {
  communityId: string;
  entry: ItemOf<"flagged_message">;
}) {
  const { message, chat } = entry;
  const locked = chat.lockedAt !== null;
  return (
    <QueueItem
      flagged
      person={entry.person}
      meta={
        <>
          <Badge variant="outline">
            {chat.kind === "direct" ? "Direct message" : `Group chat · ${chat.memberCount}`}
          </Badge>
          {locked && (
            <Badge variant="warning">
              <Lock />
              Locked
            </Badge>
          )}
          <span>{relativeTime(message.createdAt)}</span>
        </>
      }
      flags={reasonsOf(entry)}
      body={message.body}
      actions={
        <ItemActions
          actions={[
            {
              label: "Dismiss flags",
              icon: <X />,
              variant: "ghost",
              done: "Flags dismissed",
              run: () => dismissMessageFlagsAction(communityId, message.id),
            },
            locked
              ? {
                  label: "Unlock chat",
                  icon: <LockOpen />,
                  variant: "secondary",
                  done: "Chat unlocked",
                  run: () => setChatLockedAction(communityId, chat.id, false),
                }
              : {
                  label: "Lock chat",
                  icon: <Lock />,
                  variant: "destructive",
                  done: "Chat locked",
                  run: () => setChatLockedAction(communityId, chat.id, true),
                },
          ]}
        />
      }
    />
  );
}

function QueueSection<T>({
  title,
  items,
  count,
  remaining,
  loading,
  onMore,
  render,
}: {
  title: string;
  items: T[];
  count: number;
  remaining: number;
  loading: boolean;
  onMore: () => void;
  render: (item: T) => ReactNode;
}) {
  return (
    <section className="flex flex-col gap-4">
      <h2 className="flex items-center gap-2 text-sm font-semibold text-ink">
        {title}
        <span className="font-normal text-ink-4 tabular-nums">{formatNumber(count)}</span>
      </h2>
      <ul role="list" className="flex flex-col gap-3">
        {items.map(render)}
      </ul>
      {remaining > 0 ? (
        <Button variant="secondary" size="sm" className="w-fit" disabled={loading} onClick={onMore}>
          {loading
            ? "Loading…"
            : `Show ${formatNumber(Math.min(MODERATION_PAGE_SIZE, remaining))} more`}
        </Button>
      ) : null}
    </section>
  );
}

function QueueItem({
  person,
  meta,
  flags,
  flagged = false,
  title,
  body,
  actions,
}: {
  person: Person;
  meta: ReactNode;
  flags?: string[];
  flagged?: boolean;
  title?: string | null;
  body: string;
  actions: ReactNode;
}) {
  const name = nameOf(person);
  return (
    <li
      className={
        flagged
          ? "flex gap-3 rounded-card border border-danger/40 bg-surface p-4"
          : "flex gap-3 rounded-card border border-line bg-surface p-4"
      }
    >
      <NameAvatar name={name} image={person.image} className="size-9" />
      <div className="flex min-w-0 flex-1 flex-col gap-2.5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink-3">
          <span className="font-semibold text-ink">{name}</span>
          {meta}
        </div>
        {flags && flags.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant="danger" className="py-0.5 pr-2 pl-1.5 tabular-nums">
              <Flag />
              {flags.length} {flags.length === 1 ? "flag" : "flags"}
            </Badge>
            {flags
              .filter((reason) => reason.trim() !== "")
              .map((reason, i) => (
                <span key={i} className="text-sm text-ink-3">
                  “{reason}”
                </span>
              ))}
          </div>
        )}
        <div className="flex flex-col gap-1">
          {title ? <p className="text-sm font-medium text-ink">{title}</p> : null}
          <p className="line-clamp-4 text-sm whitespace-pre-wrap text-ink-2">{body}</p>
        </div>
        {actions}
      </div>
    </li>
  );
}

type ItemAction = {
  label: string;
  icon: ReactNode;
  variant: "primary" | "secondary" | "ghost" | "destructive";
  done: string;
  run: () => Promise<void>;
};

function ItemActions({ actions }: { actions: ItemAction[] }) {
  const [isPending, startTransition] = useTransition();

  function run(action: ItemAction) {
    startTransition(async () => {
      try {
        await action.run();
        toast.success(action.done);
      } catch (err) {
        toast.error("Couldn't complete", { description: (err as Error).message });
      }
    });
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {actions.map((action) => (
        <Button
          key={action.label}
          size="sm"
          variant={action.variant}
          disabled={isPending}
          onClick={() => run(action)}
        >
          {action.icon}
          {action.label}
        </Button>
      ))}
    </div>
  );
}
