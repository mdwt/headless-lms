import type { ModerationKind } from "@/lib/api/types";

export const MODERATION_PAGE_SIZE = 20;

export type ModerationCounts = Record<ModerationKind, number>;

export const MODERATION_KINDS: { kind: ModerationKind; label: string }[] = [
  { kind: "pending_post", label: "Awaiting review" },
  { kind: "flagged_post", label: "Flagged posts" },
  { kind: "flagged_comment", label: "Flagged comments" },
  { kind: "flagged_message", label: "Flagged messages" },
];

export function kindOf(value: string | string[] | undefined): ModerationKind | null {
  const raw = Array.isArray(value) ? value[0] : value;
  return MODERATION_KINDS.find((entry) => entry.kind === raw)?.kind ?? null;
}
