"use client";

import { useEffect, useState, useTransition } from "react";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { toast } from "sonner";

import { FormDialog } from "@/components/forms/form-dialog";
import { Field } from "@/components/forms/field";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import type { BundleItem, BundleRow } from "@/lib/api/types";
import { titleOf } from "@/lib/format";

import { bundleItemsAction, createBundleAction, updateBundleAction } from "../actions";
import { ContentMultiSelect } from "./content-multi-select";

const schema = z.object({
  name: z.string().trim().min(1, "Name is required").max(120, "Keep it under 120 characters"),
  contentIds: z.array(z.string()),
});

type FormValues = z.infer<typeof schema>;

const FORM_ID = "bundle-form";

export function BundleFormDialog({
  open,
  onOpenChange,
  bundle,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Present = edit mode; absent = create mode. */
  bundle?: BundleRow;
}) {
  const isEdit = Boolean(bundle);
  const [pending, startTransition] = useTransition();
  const [items, setItems] = useState<{
    bundleId: string;
    rows: BundleItem[];
    page: number;
    more: boolean;
  } | null>(null);
  const loaded = bundle && items?.bundleId === bundle.id ? items : null;
  const loadedItems = loaded?.rows ?? null;
  const [loadingMore, startLoadingMore] = useTransition();

  const {
    register,
    control,
    handleSubmit,
    reset,
    setValue,
    getValues,
    formState: { errors },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { name: "", contentIds: [] },
  });

  // Re-seed the form whenever the sheet opens (for the active bundle or a
  // blank create). Key on the stable `bundle?.id`, NOT the whole object — a
  // list revalidation while the sheet is open streams a new reference with
  // identical data, and depending on it would wipe in-progress edits.
  useEffect(() => {
    if (!open) return;
    reset({ name: bundle?.name ?? "", contentIds: [] });
    if (!bundle) return;
    let stale = false;
    bundleItemsAction(bundle.id, 1).then(
      ({ rows, more }) => {
        if (stale) return;
        setItems({ bundleId: bundle.id, rows, page: 1, more });
        reset({ name: bundle.name, contentIds: rows.map((item) => item.contentId) });
      },
      (err: Error) => {
        if (!stale) toast.error("Couldn't load the bundle's content", { description: err.message });
      },
    );
    return () => {
      stale = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, bundle?.id]);

  function loadMore() {
    if (!bundle || !loaded) return;
    const next = loaded.page + 1;
    startLoadingMore(async () => {
      try {
        const { rows, more } = await bundleItemsAction(bundle.id, next);
        const fresh = rows.filter((row) => !loaded.rows.some((r) => r.contentId === row.contentId));
        setItems({ bundleId: bundle.id, rows: [...loaded.rows, ...fresh], page: next, more });
        setValue(
          "contentIds",
          [...getValues("contentIds"), ...fresh.map((item) => item.contentId)],
          { shouldDirty: false },
        );
      } catch (err) {
        toast.error("Couldn't load the bundle's content", {
          description: (err as Error).message,
        });
      }
    });
  }

  const onSubmit = handleSubmit((values) => {
    const name = values.name.trim();
    startTransition(async () => {
      try {
        if (isEdit && bundle) {
          const current = (loadedItems ?? []).map((item) => item.contentId);
          const before = new Set(current);
          const after = new Set(values.contentIds);
          await updateBundleAction(bundle.id, {
            name: name !== bundle.name ? name : undefined,
            addContentIds: values.contentIds.filter((id) => !before.has(id)),
            removeContentIds: current.filter((id) => !after.has(id)),
          });
        } else {
          await createBundleAction({ name, contentIds: values.contentIds });
        }
        toast.success(isEdit ? "Changes saved" : "Bundle created");
        onOpenChange(false);
      } catch (e) {
        toast.error(isEdit ? "Couldn't save" : "Couldn't create bundle", {
          description: (e as Error).message,
        });
      }
    });
  });

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={isEdit ? "Edit bundle" : "New bundle"}
      formId={FORM_ID}
      submitLabel={isEdit ? "Save" : "Create bundle"}
      pending={pending}
      submitDisabled={isEdit && loadedItems === null}
    >
      <form id={FORM_ID} onSubmit={onSubmit} className="flex flex-col gap-5">
        <Field id="name" label="Name" required error={errors.name?.message}>
          <Input
            id="name"
            placeholder="e.g. Starter Pack"
            aria-invalid={Boolean(errors.name)}
            {...register("name")}
          />
        </Field>

        <Controller
          control={control}
          name="contentIds"
          render={({ field }) => (
            <Field
              id="contentIds"
              label="Content"
              hint="Courses, downloads and communities included in this bundle."
              error={errors.contentIds?.message}
            >
              <ContentMultiSelect
                id="contentIds"
                value={field.value}
                onValueChange={field.onChange}
                disabled={isEdit && loadedItems === null}
                known={(loadedItems ?? []).map((item) => ({
                  id: item.contentId,
                  title: titleOf(item),
                  type: item.type,
                }))}
              />
            </Field>
          )}
        />
        {loaded?.more ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="w-fit"
            disabled={loadingMore}
            onClick={loadMore}
          >
            {loadingMore ? "Loading…" : "Show more of this bundle's content"}
          </Button>
        ) : null}
      </form>
    </FormDialog>
  );
}
