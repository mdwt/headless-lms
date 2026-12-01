"use client";

import { useState, useTransition, type ReactNode } from "react";
import { Check, Flag, Lock, LockOpen, RotateCcw, ShieldCheck, Trash2, X } from "lucide-react";
import { toast } from "sonner";

import { NameAvatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatNumber, fullName, relativeTime } from "@/lib/format";
import type {
  CommunityModeration,
  MessageQueueEntry,
  QueueEntry,
  QueueItemStatus,
} from "@/lib/api/types";

import {
  dismissMessageFlagsAction,
  loadModerationAction,
  moderateCommentAction,
  moderatePostAction,
  setChatLockedAction,
  type PostMove,
} from "../../../../actions";
import { QUEUE_MAX, QUEUE_STEP } from "../_lib/queue";

type Person = {
  firstName: string | null;
  lastName: string | null;
  displayName: string | null;
  imageUrl: string | null;
  image: string | null;
};

function nameOf(person: Person | null): string {
  if (!person) return "Deleted user";
  return person.displayName || fullName(person) || "Unknown person";
}

export function ModerationQueue({
  communityId,
  moderation,
}: {
  communityId: string;
  moderation: CommunityModeration;
}) {
  const [server, setServer] = useState(moderation);
  const [data, setData] = useState(moderation);
  const [loading, startLoading] = useTransition();

  if (moderation !== server) {
    setServer(moderation);
    setData(moderation);
  }

  const { pending, flaggedPosts, flaggedComments, messages, totals } = data;

  function loadMore() {
    startLoading(async () => {
      try {
        setData(
          await loadModerationAction(communityId, Math.min(data.limit + QUEUE_STEP, QUEUE_MAX)),
        );
      } catch (err) {
        toast.error("Couldn't load more", { description: (err as Error).message });
      }
    });
  }
  const onMore = data.limit < QUEUE_MAX ? loadMore : undefined;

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
          count={totals.pending}
          loading={loading}
          onMore={onMore}
          render={(entry) => (
            <QueueItem
              key={entry.id}
              person={entry.author}
              meta={
                <>
                  <Badge variant="outline">{entry.space.name}</Badge>
                  <span>{relativeTime(entry.createdAt)}</span>
                </>
              }
              title={entry.title}
              body={entry.excerpt}
              actions={
                <ItemActions
                  actions={[
                    {
                      label: "Approve",
                      icon: <Check />,
                      variant: "primary",
                      done: "Post published",
                      run: () => moderatePostAction(entry.id, "approve"),
                    },
                    {
                      label: "Remove",
                      icon: <Trash2 />,
                      variant: "destructive",
                      done: "Post removed",
                      run: () => moderatePostAction(entry.id, "remove"),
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
          count={totals.flaggedPosts}
          render={(entry) => (
            <QueueItem
              key={entry.id}
              flagged
              person={entry.author}
              meta={
                <>
                  <Badge variant="outline">{entry.space.name}</Badge>
                  <StatusBadge status={entry.status} />
                  <span>{relativeTime(entry.createdAt)}</span>
                </>
              }
              flags={entry.flags}
              title={entry.title}
              body={entry.excerpt}
              actions={
                <ItemActions
                  actions={flaggedActions(entry, "Post", (move) =>
                    moderatePostAction(entry.id, move),
                  )}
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
          count={totals.flaggedComments}
          render={(entry) => (
            <QueueItem
              key={entry.id}
              flagged
              person={entry.author}
              meta={
                <>
                  <Badge variant="outline">{entry.space.name}</Badge>
                  <StatusBadge status={entry.status} />
                  <span>{relativeTime(entry.createdAt)}</span>
                </>
              }
              flags={entry.flags}
              body={entry.excerpt}
              actions={
                <ItemActions
                  actions={flaggedActions(entry, "Comment", (move) =>
                    moderateCommentAction(entry.id, move),
                  )}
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
          count={totals.flaggedMessages}
          render={(entry) => <MessageItem key={entry.id} entry={entry} />}
        />
      )}
    </div>
  );
}

function MessageItem({ entry }: { entry: MessageQueueEntry }) {
  const { chat } = entry;
  return (
    <QueueItem
      flagged
      person={entry.author}
      meta={
        <>
          <Badge variant="outline">
            {chat.kind === "direct" ? "Direct message" : `Group chat · ${chat.participantCount}`}
          </Badge>
          {chat.locked && (
            <Badge variant="warning">
              <Lock />
              Locked
            </Badge>
          )}
          <span>{relativeTime(entry.createdAt)}</span>
        </>
      }
      flags={entry.flags}
      body={entry.excerpt}
      actions={
        <ItemActions
          actions={[
            {
              label: "Dismiss flags",
              icon: <X />,
              variant: "ghost",
              done: "Flags dismissed",
              run: () => dismissMessageFlagsAction(entry.id),
            },
            chat.locked
              ? {
                  label: "Unlock chat",
                  icon: <LockOpen />,
                  variant: "secondary",
                  done: "Chat unlocked",
                  run: () => setChatLockedAction(chat.id, false),
                }
              : {
                  label: "Lock chat",
                  icon: <Lock />,
                  variant: "destructive",
                  done: "Chat locked",
                  run: () => setChatLockedAction(chat.id, true),
                },
          ]}
        />
      }
    />
  );
}

function StatusBadge({ status }: { status: QueueItemStatus }) {
  if (status === "removed") return <Badge variant="warning">Removed</Badge>;
  if (status === "pending") return <Badge variant="outline">Awaiting review</Badge>;
  return null;
}

function flaggedActions(
  entry: QueueEntry,
  noun: "Post" | "Comment",
  run: (move: PostMove) => Promise<void>,
): ItemAction[] {
  const dismiss: ItemAction = {
    label: "Dismiss flags",
    icon: <X />,
    variant: "ghost",
    done: "Flags dismissed",
    run: () => run("dismiss"),
  };
  if (entry.status === "removed") {
    return [
      dismiss,
      {
        label: `Restore ${noun.toLowerCase()}`,
        icon: <RotateCcw />,
        variant: "secondary",
        done: `${noun} restored`,
        run: () => run("restore"),
      },
    ];
  }
  const remove: ItemAction = {
    label: `Remove ${noun.toLowerCase()}`,
    icon: <Trash2 />,
    variant: "destructive",
    done: `${noun} removed`,
    run: () => run("remove"),
  };
  if (entry.status === "pending") {
    return [
      {
        label: "Approve",
        icon: <Check />,
        variant: "primary",
        done: `${noun} published`,
        run: () => run("approve"),
      },
      dismiss,
      remove,
    ];
  }
  return [dismiss, remove];
}

function QueueSection<T>({
  title,
  items,
  count,
  loading = false,
  onMore,
  render,
}: {
  title: string;
  items: T[];
  count: number;
  loading?: boolean;
  onMore?: () => void;
  render: (item: T) => ReactNode;
}) {
  const [visible, setVisible] = useState(QUEUE_STEP);
  const shown = Math.min(visible, items.length);
  const hidden = count - shown;
  return (
    <section className="flex flex-col gap-4">
      <h2 className="flex items-center gap-2 text-sm font-semibold text-ink">
        {title}
        <span className="font-normal text-ink-4 tabular-nums">{formatNumber(count)}</span>
      </h2>
      <ul role="list" className="flex flex-col gap-3">
        {items.slice(0, shown).map(render)}
      </ul>
      {hidden > 0 && (shown < items.length || onMore) ? (
        <Button
          variant="secondary"
          size="sm"
          className="w-fit"
          disabled={loading}
          onClick={() => {
            setVisible((v) => v + QUEUE_STEP);
            if (shown + QUEUE_STEP > items.length) onMore?.();
          }}
        >
          {loading ? "Loading…" : `Show ${formatNumber(Math.min(QUEUE_STEP, hidden))} more`}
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
  person: Person | null;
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
      <NameAvatar
        name={name}
        image={person?.imageUrl ?? person?.image ?? null}
        className="size-9"
      />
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
