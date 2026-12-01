"use client";

import { useEffect, useTransition } from "react";
import { unstable_rethrow, useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { toast } from "sonner";

import { Field } from "@/components/forms/field";
import { SettingsSection } from "@/components/forms/settings-section";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { isRefusal, UNREACHABLE } from "@/lib/api/refusal";
import type { Course } from "@/lib/api/types";

import { updateCourseDetailsAction } from "../../actions";
import { CategoryInput } from "../../../_components/category-input";

const schema = z.object({
  title: z.string().trim().min(1, "A title is required").max(120, "Keep it under 120 characters"),
  category: z.string().trim().min(1, "Enter a category").max(100, "Keep it under 100 characters"),
  description: z.string().trim().max(600, "Keep the description under 600 characters"),
});

type FormValues = z.infer<typeof schema>;

/** Settings → Basics: the course's title, category, and description. */
export function BasicsForm({ course, categories }: { course: Course; categories: string[] }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isDirty },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      title: course.title,
      category: course.category,
      description: course.description,
    },
  });

  // Re-sync when the server sends a fresh course (after a save revalidates).
  useEffect(() => {
    reset({ title: course.title, category: course.category, description: course.description });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [course.id, course.title, course.category, course.description]);

  function onValid(values: FormValues) {
    startTransition(async () => {
      try {
        const saved = await updateCourseDetailsAction(course.id, values);
        if (isRefusal(saved)) {
          toast.error("Couldn't Save", { description: saved.refused });
          return;
        }
        toast.success("Changes saved");
        router.refresh();
      } catch (e) {
        unstable_rethrow(e);
        toast.error("Couldn't Save", { description: UNREACHABLE });
      }
    });
  }

  return (
    <form onSubmit={handleSubmit(onValid)}>
      <SettingsSection
        title="Details"
        description="How this course is titled and categorised across the product."
        footer={
          <Button type="submit" variant="primary" disabled={isPending || !isDirty}>
            {isPending ? "Saving…" : "Save"}
          </Button>
        }
      >
        <Field id="title" label="Title" required error={errors.title?.message}>
          <Input id="title" {...register("title")} />
        </Field>
        <Field id="category" label="Category" required error={errors.category?.message}>
          <CategoryInput
            id="category"
            categories={categories}
            placeholder="e.g. Marketing"
            aria-invalid={Boolean(errors.category)}
            {...register("category")}
          />
        </Field>
        <Field
          id="description"
          label="Description"
          hint="A short summary shown on the course card."
          error={errors.description?.message}
        >
          <Textarea id="description" rows={5} {...register("description")} />
        </Field>
      </SettingsSection>
    </form>
  );
}
