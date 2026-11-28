"use client";

import { useEffect, useTransition } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { toast } from "sonner";

import { FormDialog } from "@/components/forms/form-dialog";
import { Field } from "@/components/forms/field";
import { Input } from "@/components/ui/input";
import { useBundleTitles } from "@/components/use-bundle-titles";
import { Combobox } from "@/components/ui/combobox";
import { useRemoteOptions } from "@/components/ui/use-remote-options";
import { grantTargetOf, grantTargetValue } from "@/lib/api/compose";
import { usePermissions } from "@/lib/auth/permissions-context";
import { readableTypes } from "@/lib/permissions";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

import {
  grantEntitlementAction,
  searchContentAction,
  searchStudentsAction,
  type PickerTarget,
} from "../actions";

const FORM_ID = "grant-access-form";

const TARGET_TYPES = ["course", "download", "community", "event", "bundle"] as const;

const GROUP_LABEL: Record<PickerTarget["type"], string> = {
  course: "Courses",
  download: "Downloads",
  community: "Communities",
  event: "Events",
  bundle: "Bundles",
};

const schema = z
  .object({
    studentId: z.string().min(1, "Select a student"),
    contentId: z.string().min(1, "Select a course, download, community, event or bundle"),
    expiryMode: z.enum(["never", "date"]),
    expiresAt: z.string().optional(),
  })
  .refine((d) => d.expiryMode === "never" || (!!d.expiresAt && d.expiresAt.length > 0), {
    message: "Pick an expiry date",
    path: ["expiresAt"],
  });

type FormValues = z.infer<typeof schema>;

export function GrantAccessDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [pending, startTransition] = useTransition();
  const targetTypes = readableTypes(usePermissions(), TARGET_TYPES);

  const {
    control,
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { studentId: "", contentId: "", expiryMode: "never", expiresAt: "" },
  });

  // Reset to a clean slate every time the sheet opens.
  useEffect(() => {
    if (open) reset({ studentId: "", contentId: "", expiryMode: "never", expiresAt: "" });
  }, [open, reset]);

  const expiryMode = useWatch({ control, name: "expiryMode" });

  const students = useRemoteOptions(
    async (search) =>
      (await searchStudentsAction(search)).map((s) => ({
        value: s.id,
        label: s.name,
        description: s.email ?? undefined,
      })),
    open,
  );
  const targets = useRemoteOptions(
    async (search) =>
      (await searchContentAction(search, targetTypes)).map((c) => ({
        value: grantTargetValue(c),
        label: c.title,
        description:
          c.itemCount === undefined
            ? undefined
            : `${c.itemCount} ${c.itemCount === 1 ? "item" : "items"}`,
        group: GROUP_LABEL[c.type],
      })),
    open,
  );

  const bundleTitles = useBundleTitles(useWatch({ control, name: "contentId" }));

  const onSubmit = handleSubmit((values) => {
    const input = {
      orgUserId: values.studentId,
      ...grantTargetOf(values.contentId),
      expiresAt:
        values.expiryMode === "never" || !values.expiresAt
          ? null
          : new Date(values.expiresAt).toISOString(),
    };
    startTransition(async () => {
      try {
        await grantEntitlementAction(input);
        toast.success("Access granted");
        onOpenChange(false);
      } catch (err) {
        toast.error("Couldn't grant access", { description: (err as Error).message });
      }
    });
  });

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Grant access"
      description="Grant a student access to a course, download, community, event or bundle manually. They'll get immediate access."
      formId={FORM_ID}
      submitLabel="Grant access"
      pending={pending}
    >
      <form id={FORM_ID} onSubmit={onSubmit} className="flex flex-col gap-5">
        <Controller
          control={control}
          name="studentId"
          render={({ field }) => (
            <Field id="studentId" label="Student" required error={errors.studentId?.message}>
              <Combobox
                id="studentId"
                value={field.value}
                onValueChange={field.onChange}
                options={students.options}
                onSearch={students.onSearch}
                searching={students.searching}
                placeholder="Select a student"
                searchPlaceholder="Search by name or email…"
                emptyText="No students match"
                aria-invalid={!!errors.studentId}
              />
            </Field>
          )}
        />

        <Controller
          control={control}
          name="contentId"
          render={({ field }) => (
            <Field
              id="contentId"
              label="Content"
              required
              error={errors.contentId?.message}
              hint={bundleTitles}
            >
              <Combobox
                id="contentId"
                value={field.value}
                onValueChange={field.onChange}
                options={targets.options}
                onSearch={targets.onSearch}
                searching={targets.searching}
                placeholder="Select a course, download, community, event or bundle"
                searchPlaceholder="Search courses, downloads, communities, events and bundles…"
                emptyText="No content matches"
                aria-invalid={!!errors.contentId}
              />
            </Field>
          )}
        />

        <Controller
          control={control}
          name="expiryMode"
          render={({ field }) => (
            <Field
              id="expiryMode"
              label="Access expiry"
              hint="Lifetime access never expires; set a date to time-box this entitlement."
            >
              <Select value={field.value} onValueChange={field.onChange}>
                <SelectTrigger id="expiryMode">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="never">Never expires</SelectItem>
                  <SelectItem value="date">Expires on a date</SelectItem>
                </SelectContent>
              </Select>
            </Field>
          )}
        />

        {expiryMode === "date" ? (
          <Field id="expiresAt" label="Expiry date" required error={errors.expiresAt?.message}>
            <Input
              id="expiresAt"
              type="date"
              aria-invalid={!!errors.expiresAt}
              {...register("expiresAt")}
            />
          </Field>
        ) : null}
      </form>
    </FormDialog>
  );
}
