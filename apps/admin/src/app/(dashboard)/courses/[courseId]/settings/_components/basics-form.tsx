"use client";

import { useTransition } from "react";
import { unstable_rethrow, useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";

import { Field } from "@/components/forms/field";
import { SettingsSection } from "@/components/forms/settings-section";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { isRefusal, UNREACHABLE } from "@/lib/api/refusal";
import { useResetWhen } from "@/lib/use-reset-form";
import type { Course } from "@/lib/api/types";

import { updateCourseDetailsAction } from "../../actions";
import { CategoryInput } from "../../../_components/category-input";
import { courseFormSchema, type CourseFormValues } from "../../../_components/course-form-schema";

type FormValues = CourseFormValues;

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
    resolver: zodResolver(courseFormSchema),
    defaultValues: {
      title: course.title,
      category: course.category,
      description: course.description,
    },
  });

  useResetWhen(
    reset,
    () => ({ title: course.title, category: course.category, description: course.description }),
    course.id,
    course.title,
    course.category,
    course.description,
  );

  function onValid(values: FormValues) {
    startTransition(async () => {
      try {
        const saved = await updateCourseDetailsAction(course.id, { ...values, description: values.description ?? "" });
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
        <Field id="category" label="Category" error={errors.category?.message}>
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
