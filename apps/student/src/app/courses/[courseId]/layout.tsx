import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { requireAuth } from "@/lib/auth/server-session";
import { memberApi } from "@/lib/api/server";
import { adaptCourse } from "@/lib/adapt";
import { resumeLesson } from "@/lib/progress";
import { CoursePlayer } from "@/components/player/course-player";

export default async function CourseLayout({
  params,
  children,
}: {
  params: Promise<{ courseId: string }>;
  children: ReactNode;
}) {
  const { courseId } = await params;
  const session = await requireAuth();
  const [course, outline, org, viewer, progress] = await Promise.all([
    memberApi.getCourse(courseId),
    memberApi.courseOutline(courseId),
    memberApi.org(),
    memberApi.viewer(),
    memberApi.courseProgress(courseId),
  ]);
  if (!course || !outline) notFound();

  const adapted = adaptCourse(course, outline);
  const completion = progress?.activities ?? {};

  return (
    <CoursePlayer
      course={adapted}
      studentName={session.user.name}
      orgUserId={viewer.orgUserId}
      orgName={org.name}
      initialCompletion={completion}
      initialPositions={progress?.positions ?? {}}
      resumeLessonId={resumeLesson(adapted, completion)?.id}
    >
      {children}
    </CoursePlayer>
  );
}
