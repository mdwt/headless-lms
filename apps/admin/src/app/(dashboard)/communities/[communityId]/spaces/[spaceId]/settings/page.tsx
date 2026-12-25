import { requirePermission } from "@/lib/auth/server-permissions";
import { serverApi } from "@/lib/api/server";
import { SettingsSurface } from "@/components/forms/settings-section";

import { SpaceBasicsForm } from "./_components/space-basics-form";
import { SpaceAccessForm } from "./_components/space-access-form";
import { SpaceImages } from "./_components/space-images";
import { PostRules } from "./_components/post-rules";
import { TopicsEditor } from "./_components/topics-editor";
import { LinksEditor } from "./_components/links-editor";

export default async function SpaceSettingsTab({
  params,
}: {
  params: Promise<{ communityId: string; spaceId: string }>;
}) {
  const { communityId, spaceId } = await params;
  await requirePermission("communities:write", communityId);
  const space = await serverApi.getSpace(spaceId);

  return (
    <SettingsSurface>
      <SpaceBasicsForm space={space} />
      <SpaceImages communityId={communityId} space={space} />
      <SpaceAccessForm space={space} />
      <PostRules spaceId={space.id} settings={space.settings} />
      <TopicsEditor spaceId={space.id} topics={space.topics} />
      <LinksEditor communityId={communityId} spaceId={space.id} links={space.links} />
    </SettingsSurface>
  );
}
