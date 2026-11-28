import { notFound } from "next/navigation";

import { requireAuth } from "@/lib/auth/server-session";
import { memberApi } from "@/lib/api/server";
import { adaptCourse } from "@/lib/adapt";
import { resumeLesson } from "@/lib/progress";
import type { ActivitySettings } from "@/lib/api/types";
import { renderActivityContent } from "@/components/player/content/render-activity";
import { RenderedLesson } from "@/components/player/rendered-lesson";

async function resumeActivityId(courseId: string): Promise<string | null> {
  const [course, outline, progress] = await Promise.all([
    memberApi.getCourse(courseId),
    memberApi.courseOutline(courseId),
    memberApi.courseProgress(courseId),
  ]);
  if (!course || !outline) notFound();
  return resumeLesson(adaptCourse(course, outline), progress?.activities ?? {})?.id ?? null;
}

export default async function CourseLessonPage({
  params,
  searchParams,
}: {
  params: Promise<{ courseId: string }>;
  searchParams: Promise<{ activity?: string | string[] }>;
}) {
  const { courseId } = await params;
  const { activity } = await searchParams;
  await requireAuth();

  const linked = typeof activity === "string" ? activity : null;
  let lesson = linked ? await memberApi.getActivity(courseId, linked) : null;
  if (!lesson) {
    const resumeId = await resumeActivityId(courseId);
    lesson = resumeId ? await memberApi.getActivity(courseId, resumeId) : null;
  }
  if (!lesson) return null;

  const content = (lesson.settings as ActivitySettings | null)?.content ?? null;
  return (
    <RenderedLesson lessonId={lesson.id}>
      {renderActivityContent(content, lesson.assetUrls)}
    </RenderedLesson>
  );
}
