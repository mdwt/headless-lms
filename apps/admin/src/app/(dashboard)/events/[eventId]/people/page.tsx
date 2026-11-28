import { ItemRolesSection } from "@/components/item-roles-section";

export default async function EventPeopleTab({
  params,
  searchParams,
}: {
  params: Promise<{ eventId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { eventId } = await params;
  return (
    <ItemRolesSection
      contentId={eventId}
      contentType="event"
      contentNoun="event"
      searchParams={await searchParams}
    />
  );
}
