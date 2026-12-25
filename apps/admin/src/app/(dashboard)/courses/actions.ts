"use server";

// Server actions for course mutations.

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { Content } from "@headless-lms/sdk";

import { refusable, refusableValue, type Refusal } from "@/lib/api/refusal";
import { authHeaders } from "@/lib/api/server-call";
import type { Course } from "@/lib/api/types";

/** Course-level writes surface on both the list and that course's builder page. */
function revalidateCourse(): void {
  revalidatePath("/courses");
  revalidatePath("/courses/[courseId]", "page");
}

export interface CourseInput {
  title: string;
  category?: string;
  description?: string;
}

export async function createCourseAction(input: CourseInput): Promise<Course | Refusal> {
  return refusableValue(async () => {
    const course = await Content.createCourse(
      { title: input.title, description: input.description, category: input.category },
      await authHeaders(),
    );
    revalidateCourse();
    return course;
  });
}

export async function updateCourseAction(
  id: string,
  patch: CourseInput & { status?: Course["status"] },
): Promise<Course | Refusal> {
  return refusableValue(async () => {
    const course = await Content.updateCourse(
      {
        courseId: id,
        title: patch.title,
        description: patch.description,
        category: patch.category,
        status: patch.status,
      },
      await authHeaders(),
    );
    revalidateCourse();
    return course;
  });
}

/** Publish/unpublish — a targeted status write for the row action + optimism. */
export async function setCoursePublishedAction(
  id: string,
  status: Course["status"],
): Promise<Refusal | null> {
  return refusable(async () => {
    await Content.updateCourse({ courseId: id, status }, await authHeaders());
    revalidateCourse();
  });
}

export async function deleteCourseAction(id: string): Promise<Refusal | null> {
  return refusable(async () => {
    await Content.deleteCourse({ courseId: id }, await authHeaders());
    revalidateCourse();
  });
}

export async function deleteCourseAndRedirectAction(id: string): Promise<Refusal | null> {
  const refusal = await refusable(async () => {
    await Content.deleteCourse({ courseId: id }, await authHeaders());
  });
  if (refusal) return refusal;
  revalidatePath("/courses");
  redirect("/courses");
}
