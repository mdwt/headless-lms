import { ItemRolesSection } from "@/components/item-roles-section";

export default async function DownloadPeopleTab({
  params,
  searchParams,
}: {
  params: Promise<{ downloadId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { downloadId } = await params;
  return (
    <ItemRolesSection
      contentId={downloadId}
      contentType="download"
      contentNoun="download"
      searchParams={await searchParams}
    />
  );
}
