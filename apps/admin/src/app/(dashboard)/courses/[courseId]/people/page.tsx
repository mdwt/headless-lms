import { ItemRolesSection } from "@/components/item-roles-section";

export default async function CoursePeopleTab({
  params,
  searchParams,
}: {
  params: Promise<{ courseId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { courseId } = await params;
  return (
    <ItemRolesSection
      contentId={courseId}
      contentType="course"
      contentNoun="course"
      searchParams={await searchParams}
    />
  );
}
