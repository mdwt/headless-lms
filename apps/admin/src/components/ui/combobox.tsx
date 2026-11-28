"use client";

import { useMemo, useState } from "react";
import { Check, ChevronDown } from "lucide-react";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { cn } from "@/lib/utils";

export type ComboboxOption = {
  value: string;
  label: string;
  /** Secondary line — searched alongside the label (e.g. an email). */
  description?: string;
  /** Optional group heading; options keep their given order inside a group. */
  group?: string;
  disabled?: boolean;
};

/** Lists run to thousands of rows; only this many are put in the DOM at once. */
const MAX_VISIBLE = 100;

function matches(option: ComboboxOption, terms: string[]) {
  const haystack = `${option.label} ${option.description ?? ""}`.toLowerCase();
  return terms.every((t) => haystack.includes(t));
}

/**
 * Searchable single-select for lists too long to scroll — same field API as
 * `Select` (`value` / `onValueChange`), with a filter box and grouped results.
 */
export function Combobox({
  id,
  value,
  onValueChange,
  options,
  placeholder = "Select an option",
  searchPlaceholder = "Search…",
  emptyText = "No matches",
  disabled,
  className,
  onSearch,
  searching,
  onOpenChange,
  "aria-label": ariaLabel,
  "aria-invalid": ariaInvalid,
}: {
  id?: string;
  value: string;
  onValueChange: (value: string) => void;
  options: ComboboxOption[];
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  disabled?: boolean;
  className?: string;
  onSearch?: (query: string) => void;
  searching?: boolean;
  onOpenChange?: (open: boolean) => void;
  "aria-label"?: string;
  "aria-invalid"?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<ComboboxOption | null>(null);

  const selected =
    options.find((o) => o.value === value) ?? (picked?.value === value ? picked : undefined);

  const { groups, hidden } = useMemo(() => {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const found =
      onSearch || terms.length === 0 ? options : options.filter((o) => matches(o, terms));
    const visible = found.slice(0, MAX_VISIBLE);

    const byGroup = new Map<string, ComboboxOption[]>();
    for (const option of visible) {
      const key = option.group ?? "";
      const bucket = byGroup.get(key);
      if (bucket) bucket.push(option);
      else byGroup.set(key, [option]);
    }
    return { groups: [...byGroup], hidden: found.length - visible.length };
  }, [options, query, onSearch]);

  return (
    // `modal` so the listbox stays interactive inside a dialog's focus trap.
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        onOpenChange?.(next);
      }}
      modal
    >
      <PopoverTrigger
        id={id}
        type="button"
        role="combobox"
        aria-expanded={open}
        aria-label={ariaLabel}
        aria-invalid={ariaInvalid}
        disabled={disabled}
        className={cn(
          "flex h-9 w-full items-center justify-between gap-2 rounded-md border border-input bg-surface px-3 text-sm text-ink outline-none transition-colors",
          "focus-visible:border-brand focus-visible:ring-2 focus-visible:ring-brand/25",
          "disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-danger",
          className,
        )}
      >
        <span className={cn("truncate text-left", !selected && "text-ink-4")}>
          {selected ? (
            <>
              {selected.label}
              {selected.description ? ` · ${selected.description}` : null}
            </>
          ) : (
            placeholder
          )}
        </span>
        <ChevronDown className="size-4 shrink-0 text-ink-3" />
      </PopoverTrigger>

      <PopoverContent className="w-(--radix-popover-trigger-width) p-0">
        <Command shouldFilter={false} defaultValue={value || undefined} loop>
          <CommandInput
            value={query}
            onValueChange={(next) => {
              setQuery(next);
              onSearch?.(next);
            }}
            placeholder={searchPlaceholder}
            autoFocus
          />
          <CommandList>
            <CommandEmpty>{searching ? "Searching…" : emptyText}</CommandEmpty>
            {groups.map(([heading, items]) => (
              <CommandGroup key={heading || "_"} heading={heading || undefined}>
                {items.map((option) => (
                  <CommandItem
                    key={option.value}
                    value={option.value}
                    disabled={option.disabled}
                    onSelect={() => {
                      setPicked(option);
                      onValueChange(option.value);
                      setOpen(false);
                      setQuery("");
                      onSearch?.("");
                    }}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{option.label}</span>
                      {option.description ? (
                        <span className="block truncate text-xs text-ink-3">
                          {option.description}
                        </span>
                      ) : null}
                    </span>
                    {option.value === value ? (
                      <Check className="size-4 shrink-0 text-brand" />
                    ) : null}
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
          </CommandList>
          {hidden > 0 ? (
            <p className="border-t border-line px-3 py-2 text-xs text-ink-4">
              {hidden.toLocaleString()} more — keep typing to narrow the list.
            </p>
          ) : null}
        </Command>
      </PopoverContent>
    </Popover>
  );
}
