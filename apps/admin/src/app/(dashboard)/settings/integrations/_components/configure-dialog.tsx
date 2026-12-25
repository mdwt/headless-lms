"use client";

import { unstable_rethrow } from "next/navigation";
import type { JsonValueInput } from "@headless-lms/sdk";

import { useEffect, useTransition } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";

import { FormDialog } from "@/components/forms/form-dialog";
import { Field } from "@/components/forms/field";
import { Switch } from "@/components/ui/switch";
import { SchemaFields, schemaDefaults } from "@/components/forms/schema-fields";
import { UNREACHABLE } from "@/lib/api/refusal";

import { configureConnectionAction } from "../actions";
import type { IntegrationRow } from "../integrations-view";

const FORM_ID = "configure-connection-form";

interface FormValues {
  config: Record<string, unknown>;
  active: boolean;
}

/** Configure flow: the connection's config fields (schema-rendered) + active flag. */
export function ConfigureDialog({
  row,
  open,
  onOpenChange,
}: {
  row: IntegrationRow | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [pending, startTransition] = useTransition();
  const { control, handleSubmit, reset } = useForm<FormValues>({
    defaultValues: { config: {}, active: true },
  });

  const integration = row?.integration;
  const connection = row?.connection;
  const name = integration ? integration.id.charAt(0).toUpperCase() + integration.id.slice(1) : "";

  // Seed from the connection's current config/active whenever the sheet opens.
  useEffect(() => {
    if (open && integration && connection) {
      reset({
        config: schemaDefaults(integration.configSchema, connection.config),
        active: connection.active,
      });
    }
  }, [open, integration, connection, reset]);

  const onSubmit = handleSubmit((values) => {
    if (!connection) return;
    startTransition(async () => {
      try {
        const refusal = await configureConnectionAction(connection.id, {
          config: values.config as Record<string, JsonValueInput> | undefined,
          active: values.active,
        });
        if (refusal) {
          toast.error(`Couldn't update ${name}`, { description: refusal.refused });
          return;
        }
        toast.success(`${name} updated`);
        onOpenChange(false);
      } catch (e) {
        unstable_rethrow(e);
        toast.error(`Couldn't update ${name}`, { description: UNREACHABLE });
      }
    });
  });

  if (!integration || !connection) return null;

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Configure ${name}`}
      formId={FORM_ID}
      submitLabel="Save"
      pending={pending}
    >
      <form id={FORM_ID} onSubmit={onSubmit} className="flex flex-col gap-5">
        <SchemaFields schema={integration.configSchema} control={control} namePrefix="config" />
        <Controller
          control={control}
          name="active"
          render={({ field }) => (
            <Field
              id="active"
              label="Active"
              hint="Inactive connections keep their credentials but are skipped by callers."
            >
              <Switch id="active" checked={field.value} onCheckedChange={field.onChange} />
            </Field>
          )}
        />
      </form>
    </FormDialog>
  );
}
