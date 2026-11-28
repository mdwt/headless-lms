"use client";

import { createContext, useContext, type ReactNode } from "react";

import { Skeleton } from "@/components/ui/skeleton";

export const CurrentLessonContext = createContext("");

export function RenderedLesson({ lessonId, children }: { lessonId: string; children: ReactNode }) {
  const current = useContext(CurrentLessonContext);
  if (lessonId !== current) {
    return (
      <div className="mx-auto flex max-w-[760px] flex-col gap-4 px-6 py-10" aria-busy="true">
        <Skeleton className="h-8 w-2/3" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-5/6" />
        <Skeleton className="h-4 w-3/4" />
      </div>
    );
  }
  return <>{children}</>;
}
