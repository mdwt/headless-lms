"use client";

import { useState, useTransition } from "react";
import { unstable_rethrow, useRouter } from "next/navigation";
import { BookOpen, CalendarDays, Download, Plus, Users, X } from "lucide-react";
import { toast } from "sonner";

import { Field } from "@/components/forms/field";
import { SettingsSection } from "@/components/forms/settings-section";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { useRemoteOptions } from "@/components/ui/use-remote-options";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { isRefusal, type Refusal, UNREACHABLE } from "@/lib/api/refusal";
import type { ContentType, SpaceLinkRow } from "@/lib/api/types";

import {
  addSpaceLinkAction,
  removeSpaceLinkAction,
  reorderSpaceLinksAction,
  searchLinkableContentAction,
} from "../../../../../actions";
import { SortableList, SortableRow } from "./sortable-row";

const TYPE: Record<ContentType, { label: string; group: string; icon: typeof BookOpen }> = {
  course: { label: "Course", group: "Courses", icon: BookOpen },
  download: { label: "Download", group: "Downloads", icon: Download },
  community: { label: "Community", group: "Communities", icon: Users },
  event: { label: "Event", group: "Events", icon: CalendarDays },
};

export function LinksEditor({
  communityId,
  spaceId,
  links: initial,
}: {
  communityId: string;
  spaceId: string;
  links: SpaceLinkRow[];
}) {
  const router = useRouter();
  const [links, setLinks] = useState(initial);
  const [server, setServer] = useState(initial);
  const [adding, setAdding] = useState(false);
  const [isPending, startTransition] = useTransition();

  if (initial !== server) {
    setServer(initial);
    setLinks(initial);
  }

  const linked = new Set([communityId, ...links.map((l) => l.contentId)]);

  function reorder(next: SpaceLinkRow[]) {
    setLinks(next);
    startTransition(async () => {
      try {
        const refusal = await reorderSpaceLinksAction(
          spaceId,
          next.map((l) => l.id),
        );
        if (refusal) {
          toast.error("Couldn't reorder links", { description: refusal.refused });
          router.refresh();
          return;
        }
      } catch (e) {
        unstable_rethrow(e);
        toast.error("Couldn't reorder links", { description: UNREACHABLE });
        router.refresh();
      }
    });
  }

  function remove(link: SpaceLinkRow) {
    startTransition(async () => {
      try {
        const refusal = await removeSpaceLinkAction(spaceId, link.id);
        if (refusal) {
          toast.error("Couldn't remove link", { description: refusal.refused });
          return;
        }
        toast.success("Link removed");
      } catch (e) {
        unstable_rethrow(e);
        toast.error("Couldn't remove link", { description: UNREACHABLE });
      }
    });
  }

  return (
    <SettingsSection
      title="Links"
      description="Courses, downloads and communities shown in this space. A link doesn't give access; members open what they hold."
    >
      {links.length > 0 && (
        <SortableList items={links} idOf={(l) => l.id} onReorder={reorder}>
          {links.map((link) => {
            const type = TYPE[link.type];
            const Icon = type.icon;
            return (
              <SortableRow key={link.id} id={link.id} label={link.title}>
                <Icon className="size-4 shrink-0 text-ink-4" aria-hidden />
                <div className="flex min-w-0 flex-1 items-baseline gap-2">
                  <p className="truncate text-sm font-medium text-ink">{link.title}</p>
                  <p className="shrink-0 text-sm text-ink-4">{type.label}</p>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Remove ${link.title}`}
                  disabled={isPending}
                  onClick={() => remove(link)}
                >
                  <X />
                </Button>
              </SortableRow>
            );
          })}
        </SortableList>
      )}
      <Button
        type="button"
        variant="secondary"
        size="sm"
        className="w-fit"
        onClick={() => setAdding(true)}
      >
        <Plus />
        Add link
      </Button>

      <AddLinkDialog
        open={adding}
        onOpenChange={setAdding}
        linked={linked}
        onAdd={(contentId) => addSpaceLinkAction(spaceId, contentId)}
      />
    </SettingsSection>
  );
}

function AddLinkDialog({
  open,
  onOpenChange,
  linked,
  onAdd,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  linked: Set<string>;
  onAdd: (contentId: string) => Promise<Refusal | null>;
}) {
  const [contentId, setContentId] = useState("");
  const [isPending, startTransition] = useTransition();
  const content = useRemoteOptions(async (search) => {
    const found = await searchLinkableContentAction(search);
    return isRefusal(found)
      ? found
      : found.map((c) => ({
          value: c.id,
          label: c.title,
          group: TYPE[c.type].group,
        }));
  }, open);
  const options = content.options.filter((o) => !linked.has(o.value));

  function submit() {
    startTransition(async () => {
      try {
        const refusal = await onAdd(contentId);
        if (refusal) {
          toast.error("Couldn't add link", { description: refusal.refused });
          return;
        }
        toast.success("Link added");
        setContentId("");
        onOpenChange(false);
      } catch (e) {
        unstable_rethrow(e);
        toast.error("Couldn't add link", { description: UNREACHABLE });
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !isPending && onOpenChange(o)}>
      <DialogContent className="sm:max-w-md" showCloseButton={!isPending}>
        <DialogHeader>
          <DialogTitle>Add link</DialogTitle>
          <DialogDescription>
            The link is added at the end of the space&apos;s list.
          </DialogDescription>
        </DialogHeader>
        <Field id="space-link" label="Course, download or community">
          <Combobox
            id="space-link"
            value={contentId}
            onValueChange={setContentId}
            options={options}
            onSearch={content.onSearch}
            searching={content.searching}
            placeholder="Select content"
            searchPlaceholder="Search courses, downloads and communities…"
            emptyText="Nothing to link matches."
          />
        </Field>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={isPending}>
            Cancel
          </Button>
          <Button variant="primary" onClick={submit} disabled={isPending || contentId === ""}>
            Add link
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
