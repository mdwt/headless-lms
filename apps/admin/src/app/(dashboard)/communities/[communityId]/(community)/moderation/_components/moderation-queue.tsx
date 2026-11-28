"use client";

import { useTransition, type ReactNode } from "react";
import { Check, Flag, Lock, LockOpen, ShieldCheck, Trash2, X } from "lucide-react";
import { toast } from "sonner";

import { NameAvatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { personLines, relativeTime } from "@/lib/format";
import type { ModerationItem, ModerationKind } from "@/lib/api/types";

import {
  dismissMessageFlagsAction,
  moderateCommentAction,
  moderatePostAction,
  setChatLockedAction,
} from "../../../../actions";

type Person = ModerationItem["person"];
type ItemOf<K extends ModerationKind> = Extract<ModerationItem, { kind: K }>;

const KIND_LABELS: Record<ModerationKind, string> = {
  pending_post: "Awaiting review",
  flagged_post: "Flagged post",
  flagged_comment: "Flagged comment",
  flagged_message: "Flagged message",
};

function nameOf(person: Person): string {
  return personLines(person, "Unknown person").name;
}

function reasonsOf(item: ModerationItem): string[] {
  return item.flags.map((flag) => flag.reason);
}

export function ModerationQueue({
  communityId,
  spaceNames,
  items,
  showKind,
}: {
  communityId: string;
  spaceNames: Record<string, string>;
  items: ModerationItem[];
  showKind: boolean;
}) {
  const spaceName = (spaceId: string) => spaceNames[spaceId] ?? "Space";
  const kindBadge = (kind: ModerationKind) =>
    showKind ? <Badge variant="outline">{KIND_LABELS[kind]}</Badge> : null;

  if (items.length === 0) {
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
    <ul role="list" className="flex flex-col gap-3">
      {items.map((entry) => {
        if (entry.kind === "pending_post") {
          return (
            <QueueItem
              key={`${entry.kind}:${entry.post.id}`}
              person={entry.person}
              meta={
                <>
                  {kindBadge(entry.kind)}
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
          );
        }
        if (entry.kind === "flagged_post") {
          return (
            <QueueItem
              key={`${entry.kind}:${entry.post.id}`}
              flagged
              person={entry.person}
              meta={
                <>
                  {kindBadge(entry.kind)}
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
          );
        }
        if (entry.kind === "flagged_comment") {
          return (
            <QueueItem
              key={`${entry.kind}:${entry.comment.id}`}
              flagged
              person={entry.person}
              meta={
                <>
                  {kindBadge(entry.kind)}
                  <Badge variant="outline">{spaceName(entry.spaceId)}</Badge>
                </>
              }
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
          );
        }
        return (
          <MessageItem
            key={`${entry.kind}:${entry.message.id}`}
            communityId={communityId}
            entry={entry}
            kindBadge={kindBadge(entry.kind)}
          />
        );
      })}
    </ul>
  );
}

function MessageItem({
  communityId,
  entry,
  kindBadge,
}: {
  communityId: string;
  entry: ItemOf<"flagged_message">;
  kindBadge: ReactNode;
}) {
  const { message, chat } = entry;
  const locked = chat.lockedAt !== null;
  return (
    <QueueItem
      flagged
      person={entry.person}
      meta={
        <>
          {kindBadge}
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
