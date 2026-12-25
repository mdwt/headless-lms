import { Flag } from "lucide-react";

import type { CommentFlag, CommentListItem } from "@/lib/api/types";
import { Badge } from "@/components/ui/badge";
import { NameAvatar } from "@/components/ui/avatar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { authorName, fullName, relativeTime, withMentionNames } from "@/lib/format";
import { cn } from "@/lib/utils";

const STATUS: Record<
  CommentListItem["status"],
  { label: string; variant: "success" | "warning" | "neutral" }
> = {
  published: { label: "Published", variant: "success" },
  pending: { label: "Pending", variant: "warning" },
  removed: { label: "Removed", variant: "neutral" },
};

/** Everything about a comment that is read-only: byline, badges, body, replies.
 *  Rendered on the server and handed to the client row as children. */
export function CommentBody({
  comment,
  replies,
}: {
  comment: CommentListItem;
  replies: CommentListItem[];
}) {
  const removed = comment.status === "removed";
  const status = STATUS[comment.status];
  const flags = comment.flags;

  return (
    <>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className={cn("text-sm font-semibold", removed ? "text-ink-3" : "text-ink")}>
          {authorName(comment.author)}
        </span>
        {comment.authorEmail ? (
          <span className="truncate text-xs text-ink-3">{comment.authorEmail}</span>
        ) : null}
        <span className="text-ink-faint">·</span>
        <span className="text-xs text-ink-3">
          {relativeTime(comment.createdAt)}
          {comment.editedAt ? " · edited" : ""}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {comment.activity && <Badge variant="outline">{comment.activity.title}</Badge>}
        <Badge variant={status.variant}>{status.label}</Badge>
        {flags.length > 0 && <FlagsBadge flags={flags} />}
      </div>

      <p
        className={cn(
          "text-sm leading-relaxed whitespace-pre-wrap",
          removed ? "text-ink-3 line-through decoration-ink-faint" : "text-ink",
        )}
      >
        {withMentionNames(comment.body, comment.mentions)}
      </p>

      {replies.map((reply) => (
        <Reply key={reply.id} reply={reply} />
      ))}
    </>
  );
}

function FlagsBadge({ flags }: { flags: CommentFlag[] }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge variant="danger">
          <Flag />
          {flags.length} {flags.length === 1 ? "report" : "reports"}
        </Badge>
      </TooltipTrigger>
      <TooltipContent>
        {flags
          .map((flag) => `${fullName(flag.reporter)}${flag.reason ? ` — ${flag.reason}` : ""}`)
          .join(" · ")}
      </TooltipContent>
    </Tooltip>
  );
}

function Reply({ reply }: { reply: CommentListItem }) {
  return (
    <div className="flex gap-2.5 rounded-card bg-muted/50s p-3">
      <NameAvatar
        name={authorName(reply.author)}
        image={reply.author?.image ?? null}
        className="size-6"
      />
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-ink">{authorName(reply.author)}</span>
          {reply.author?.team && reply.author.roleName ? (
            <Badge variant="brand">{reply.author.roleName}</Badge>
          ) : null}
          <span className="text-xs text-ink-3">
            {relativeTime(reply.createdAt)}
            {reply.editedAt ? " · edited" : ""}
          </span>
        </div>
        <p className="mt-1 text-[13px] leading-relaxed whitespace-pre-wrap text-ink-2">
          {withMentionNames(reply.body, reply.mentions)}
        </p>
      </div>
    </div>
  );
}
