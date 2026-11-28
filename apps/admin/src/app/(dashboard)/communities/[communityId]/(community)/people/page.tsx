import { ItemRolesSection } from "@/components/item-roles-section";

export default async function CommunityPeopleTab({
  params,
  searchParams,
}: {
  params: Promise<{ communityId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { communityId } = await params;
  return (
    <ItemRolesSection
      contentId={communityId}
      contentType="community"
      contentNoun="community"
      searchParams={await searchParams}
    />
  );
}
