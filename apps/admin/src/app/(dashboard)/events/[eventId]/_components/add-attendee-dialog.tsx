"use client";

import { unstable_rethrow } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { toast } from "sonner";

import { FormDialog } from "@/components/forms/form-dialog";
import { Field } from "@/components/forms/field";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { useRemoteOptions } from "@/components/ui/use-remote-options";
import { isRefusal, UNREACHABLE } from "@/lib/api/refusal";

import { searchPeopleAction } from "../../../settings/team/actions";
import { addEventAttendeeAction } from "../../actions";

const FORM_ID = "add-attendee-form";

const schema = z.object({
  orgUserId: z.string().min(1, "Pick a person"),
});

type FormValues = z.infer<typeof schema>;

function AddAttendeeDialog({
  open,
  onOpenChange,
  eventId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  eventId: string;
}) {
  const [pending, startTransition] = useTransition();
  const {
    control,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<FormValues>({ resolver: zodResolver(schema), defaultValues: { orgUserId: "" } });

  useEffect(() => {
    if (open) reset({ orgUserId: "" });
  }, [open, reset]);

  const people = useRemoteOptions(async (search) => {
    const found = await searchPeopleAction(search, eventId);
    return isRefusal(found)
      ? found
      : found.map((p) => ({
          value: p.id,
          label: p.name,
          description: p.email ?? undefined,
        }));
  }, open);

  const onSubmit = handleSubmit((values) => {
    const person = people.optionFor(values.orgUserId);
    startTransition(async () => {
      try {
        const refusal = await addEventAttendeeAction(eventId, values.orgUserId);
        if (refusal) {
          toast.error("Couldn't add attendee", { description: refusal.refused });
          return;
        }
        toast.success(`${person?.label ?? "They"} added`);
        onOpenChange(false);
      } catch (e) {
        unstable_rethrow(e);
        toast.error("Couldn't add attendee", { description: UNREACHABLE });
      }
    });
  });

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Add people"
      description="They're granted the event and told they're going."
      formId={FORM_ID}
      submitLabel="Add"
      pending={pending}
    >
      <form id={FORM_ID} onSubmit={onSubmit} className="flex flex-col gap-5">
        <Controller
          control={control}
          name="orgUserId"
          render={({ field }) => (
            <Field id="orgUserId" label="Person" required error={errors.orgUserId?.message}>
              <Combobox
                id="orgUserId"
                value={field.value}
                onValueChange={field.onChange}
                options={people.options}
                onSearch={people.onSearch}
                searching={people.searching}
                placeholder="Select a person"
                searchPlaceholder="Search by name or email…"
                emptyText="No one matches"
                aria-invalid={Boolean(errors.orgUserId)}
              />
            </Field>
          )}
        />
      </form>
    </FormDialog>
  );
}

export function AddAttendeeButton({
  eventId,
  blockedReason,
}: {
  eventId: string;
  blockedReason: string | null;
}) {
  const [open, setOpen] = useState(false);

  return (
    <div className="flex items-center gap-3">
      {blockedReason ? <span className="text-sm text-ink-4">{blockedReason}</span> : null}
      <Button
        variant="secondary"
        size="sm"
        onClick={() => setOpen(true)}
        disabled={blockedReason !== null}
      >
        Add people
      </Button>
      <AddAttendeeDialog open={open} onOpenChange={setOpen} eventId={eventId} />
    </div>
  );
}
