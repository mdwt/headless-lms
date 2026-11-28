import Link from "@/components/ui/link";

import type { ModerationKind } from "@/lib/api/types";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  listHref,
  type RawSearchParams,
} from "@/app/(dashboard)/courses/[courseId]/discussion/_lib/list-url";

import { MODERATION_KINDS, type ModerationCounts } from "../_lib/queue";

export function ModerationTabs({
  path,
  search,
  kind,
  counts,
}: {
  path: string;
  search: RawSearchParams;
  kind: ModerationKind | null;
  counts: ModerationCounts;
}) {
  const all = MODERATION_KINDS.reduce((sum, entry) => sum + counts[entry.kind], 0);
  const tabs = [
    { value: null, label: "All", count: all },
    ...MODERATION_KINDS.map((entry) => ({
      value: entry.kind,
      label: entry.label,
      count: counts[entry.kind],
    })),
  ];
  return (
    <div className="inline-flex w-fit flex-wrap items-center rounded-md border border-line p-0.5">
      {tabs.map((tab) => (
        <Link
          key={tab.value ?? "all"}
          href={listHref(path, search, { kind: tab.value })}
          aria-current={kind === tab.value ? "page" : undefined}
          className={cn(
            "inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition-colors",
            kind === tab.value ? "bg-surface-2 text-ink" : "text-ink-3 hover:text-ink",
          )}
        >
          {tab.label}
          <span className="text-ink-4 tabular-nums">{formatNumber(tab.count)}</span>
        </Link>
      ))}
    </div>
  );
}
