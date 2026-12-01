"use client";

import { unstable_rethrow } from "next/navigation";
import { useEffect, useTransition } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";

import { FormDialog } from "@/components/forms/form-dialog";
import { Field } from "@/components/forms/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";

import { createCourseAction, updateCourseAction } from "../actions";
import { CategoryInput } from "./category-input";
import { isRefusal, UNREACHABLE } from "@/lib/api/refusal";
import type { Course } from "@/lib/api/types";

const schema = z.object({
  title: z.string().trim().min(1, "Title is required").max(120, "Keep it under 120 characters"),
  category: z.string().trim().min(1, "Enter a category").max(100, "Keep it under 100 characters"),
  description: z.string().trim().max(600, "Keep it under 600 characters").optional(),
});

type FormValues = z.infer<typeof schema>;

const FORM_ID = "course-form";

export function CourseFormDialog({
  open,
  onOpenChange,
  course,
  categories,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Present = edit mode; absent = create mode. */
  course?: Course;
  categories: string[];
}) {
  const isEdit = Boolean(course);
  const [pending, startTransition] = useTransition();

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      title: "",
      category: "",
      description: "",
    },
  });

  // Re-seed the form whenever the dialog opens (for the active course or a blank
  // create). Key on the stable `course?.id`, NOT the whole `course` object — a
  // list revalidation while the dialog is open streams a new `course` reference
  // with identical data, and depending on it would wipe in-progress edits.
  useEffect(() => {
    if (!open) return;
    reset({
      title: course?.title ?? "",
      category: course?.category ?? "",
      description: course?.description ?? "",
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, course?.id]);

  const onSubmit = handleSubmit((values) => {
    const input = {
      title: values.title.trim(),
      category: values.category.trim(),
      description: values.description?.trim() ?? "",
    };
    startTransition(async () => {
      try {
        const saved =
          isEdit && course
            ? await updateCourseAction(course.id, input)
            : await createCourseAction(input);
        if (isRefusal(saved)) {
          toast.error(isEdit ? "Couldn't Save" : "Couldn't create course", {
            description: saved.refused,
          });
          return;
        }
        toast.success(isEdit ? "Changes saved" : "Course created");
        onOpenChange(false);
      } catch (e) {
        unstable_rethrow(e);
        toast.error(isEdit ? "Couldn't Save" : "Couldn't create course", {
          description: UNREACHABLE,
        });
      }
    });
  });

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={isEdit ? "Edit course" : "New course"}
      description={
        isEdit
          ? "Update the course details. Content is managed in the builder."
          : "Create a draft course. You can add modules and lessons next."
      }
      formId={FORM_ID}
      submitLabel={isEdit ? "Save" : "Create course"}
      pending={pending}
    >
      <form id={FORM_ID} onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
        <Field id="title" label="Title" required error={errors.title?.message}>
          <Input
            id="title"
            placeholder="e.g. Foundations of Product Design"
            autoFocus
            aria-invalid={Boolean(errors.title)}
            {...register("title")}
          />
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
          error={errors.description?.message}
          hint="A short summary shown on the course card."
        >
          <Textarea
            id="description"
            rows={4}
            placeholder="What will students learn?"
            aria-invalid={Boolean(errors.description)}
            {...register("description")}
          />
        </Field>
      </form>
    </FormDialog>
  );
}
