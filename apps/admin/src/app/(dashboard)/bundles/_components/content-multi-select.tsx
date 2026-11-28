"use client";

import { useMemo, useState } from "react";

import { useRemoteOptions } from "@/components/ui/use-remote-options";
import {
  BookOpen,
  CalendarDays,
  Check,
  ChevronDown,
  FileDown,
  Users,
  X,
  type LucideIcon,
} from "lucide-react";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import type { ContentType } from "@/lib/api/types";
import { cn } from "@/lib/utils";

import { usePermissions } from "@/lib/auth/permissions-context";
import { readableTypes } from "@/lib/permissions";

import { searchContentAction } from "../../entitlements/actions";

export type LiteContent = { id: string; title: string; type: ContentType };

type ContentOption = { value: string; label: string; type: ContentType };

function optionOf(item: LiteContent): ContentOption {
  return { value: item.id, label: item.title, type: item.type };
}

const CONTENT_TYPES = ["course", "download", "community", "event"] as const;

const GROUPS: [string, ContentType][] = [
  ["Courses", "course"],
  ["Downloads", "download"],
  ["Communities", "community"],
  ["Events", "event"],
];

const TYPE_ICON: Record<ContentType, LucideIcon> = {
  course: BookOpen,
  download: FileDown,
  community: Users,
  event: CalendarDays,
};

/**
 * Multi-select picker for bundle content: a searchable course/download/community
 * listbox that stays open across toggles, with the selection listed underneath
 * as removable rows. Same trigger/list styling as `Combobox`.
 */
export function ContentMultiSelect({
  id,
  value,
  onValueChange,
  known,
  disabled,
  "aria-invalid": ariaInvalid,
}: {
  id?: string;
  value: string[];
  onValueChange: (value: string[]) => void;
  known: LiteContent[];
  disabled?: boolean;
  "aria-invalid"?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const types = readableTypes(usePermissions(), CONTENT_TYPES);
  const content = useRemoteOptions<ContentOption>(
    async (search) => (await searchContentAction(search, types)).map(optionOf),
    open,
    known.map(optionOf),
  );

  const selected = value
    .map((cid) => content.optionFor(cid))
    .filter((c): c is ContentOption => !!c)
    .map((c) => ({ id: c.value, title: c.label, type: c.type }));

  const groups = useMemo(
    () =>
      GROUPS.map(
        ([heading, type]) =>
          [
            heading,
            content.options
              .filter((c) => c.type === type)
              .map((c) => ({ id: c.value, title: c.label, type: c.type })),
          ] as const,
      ).filter(([, items]) => items.length > 0),
    [content.options],
  );

  const toggle = (contentId: string) => {
    onValueChange(
      value.includes(contentId) ? value.filter((v) => v !== contentId) : [...value, contentId],
    );
  };

  return (
    <div className="flex flex-col gap-2">
      {/* `modal` so the listbox stays interactive inside a dialog's focus trap. */}
      <Popover open={open} onOpenChange={setOpen} modal>
        <PopoverTrigger
          id={id}
          type="button"
          role="combobox"
          aria-expanded={open}
          aria-invalid={ariaInvalid}
          disabled={disabled}
          className={cn(
            "flex h-9 w-full items-center justify-between gap-2 rounded-md border border-input bg-surface px-3 text-sm text-ink outline-none transition-colors",
            "focus-visible:border-brand focus-visible:ring-2 focus-visible:ring-brand/25",
            "disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-danger",
          )}
        >
          <span className={cn("truncate text-left", selected.length === 0 && "text-ink-4")}>
            {selected.length === 0
              ? "Add courses, downloads and communities"
              : `${selected.length} ${selected.length === 1 ? "item" : "items"} selected`}
          </span>
          <ChevronDown className="size-4 shrink-0 text-ink-3" />
        </PopoverTrigger>

        <PopoverContent className="w-(--radix-popover-trigger-width) p-0">
          <Command shouldFilter={false} loop>
            <CommandInput
              value={query}
              onValueChange={(next) => {
                setQuery(next);
                content.onSearch(next);
              }}
              placeholder="Search courses, downloads and communities…"
              autoFocus
            />
            <CommandList>
              <CommandEmpty>{content.searching ? "Searching…" : "No content matches"}</CommandEmpty>
              {groups.map(([heading, items]) => (
                <CommandGroup key={heading} heading={heading}>
                  {items.map((item) => {
                    const isSelected = value.includes(item.id);
                    return (
                      <CommandItem key={item.id} value={item.id} onSelect={() => toggle(item.id)}>
                        <span className="min-w-0 flex-1 truncate">{item.title}</span>
                        {isSelected ? <Check className="size-4 shrink-0 text-brand" /> : null}
                      </CommandItem>
                    );
                  })}
                </CommandGroup>
              ))}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>

      {selected.length > 0 ? (
        <ul className="flex flex-col divide-y divide-line">
          {selected.map((item) => {
            const Icon = TYPE_ICON[item.type];
            return (
              <li key={item.id} className="flex items-center gap-2 py-1.5 text-sm">
                <Icon className="size-4 shrink-0 text-ink-3" />
                <span className="min-w-0 flex-1 truncate text-ink">{item.title}</span>
                <button
                  type="button"
                  onClick={() => toggle(item.id)}
                  disabled={disabled}
                  aria-label={`Remove ${item.title}`}
                  className="rounded-sm p-0.5 text-ink-3 outline-none transition-colors hover:text-danger focus-visible:ring-2 focus-visible:ring-ring/40"
                >
                  <X className="size-4" />
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
