"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { Chats, Communities, Content, Discussion, Notifications, Posts } from "@headless-lms/sdk";

import { serverApi } from "@/lib/api/server";
import { authHeaders } from "@/lib/api/server-call";
import { personLines } from "@/lib/format";
import { listRefusal, type ListRefusal } from "@/components/notification-categories/problems";
import { refusable, type Refusal } from "@/lib/api/refusal";
import type {
  Community,
  CommunityStatus,
  DigestSchedule,
  DmSettings,
  MessageQueueEntry,
  NotificationCategory,
  QueueEntry,
  QueuePage,
  Space,
  SpaceAccessRule,
  SpaceSettings,
} from "@/lib/api/types";

function revalidateCommunity(): void {
  revalidatePath("/communities");
  revalidatePath("/communities/[communityId]", "layout");
}

export interface CommunityPatch {
  title?: string;
  description?: string;
  thumbnailAssetId?: string | null;
}

export async function createCommunityAction(input: {
  title: string;
  description?: string;
}): Promise<Community> {
  const community = await Communities.createCommunity(input, await authHeaders());
  revalidatePath("/communities");
  return community;
}

export async function updateCommunityAction(
  communityId: string,
  patch: CommunityPatch,
): Promise<Community> {
  const community = await Communities.updateCommunity(
    { communityId, ...patch },
    await authHeaders(),
  );
  revalidateCommunity();
  return community;
}

export async function setCommunityPublishedAction(
  communityId: string,
  status: CommunityStatus,
): Promise<void> {
  await Communities.updateCommunity({ communityId, status }, await authHeaders());
  revalidateCommunity();
}

export async function deleteCommunityAction(communityId: string): Promise<void> {
  await Communities.deleteCommunity({ communityId }, await authHeaders());
  revalidatePath("/communities");
}

export async function deleteCommunityAndRedirectAction(communityId: string): Promise<void> {
  await Communities.deleteCommunity({ communityId }, await authHeaders());
  revalidatePath("/communities");
  redirect("/communities");
}

export async function patchDmSettingsAction(
  communityId: string,
  patch: Partial<DmSettings>,
): Promise<DmSettings> {
  const community = await Communities.updateCommunity(
    { communityId, settings: patch },
    await authHeaders(),
  );
  revalidateCommunity();
  return community.settings.dm;
}

export async function patchDigestScheduleAction(
  communityId: string,
  digest: DigestSchedule | null,
): Promise<DigestSchedule | null> {
  const community = await Communities.updateCommunity(
    { communityId, settings: { digest } },
    await authHeaders(),
  );
  revalidateCommunity();
  return community.settings.digest;
}

export interface SpaceInput {
  name?: string;
  description?: string;
  accessRule?: SpaceAccessRule;
  capacity?: number | null;
  settings?: Partial<SpaceSettings>;
  coverAssetId?: string | null;
  backgroundAssetId?: string | null;
  iconAssetId?: string | null;
}

export async function createSpaceAction(
  communityId: string,
  input: SpaceInput & { name: string },
): Promise<Space> {
  const space = await Communities.createSpace({ communityId, ...input }, await authHeaders());
  revalidateCommunity();
  return space;
}

export async function updateSpaceAction(
  communityId: string,
  spaceId: string,
  patch: SpaceInput,
): Promise<Space> {
  const space = await Communities.updateSpace(
    { communityId, spaceId, ...patch },
    await authHeaders(),
  );
  revalidateCommunity();
  return space;
}

export async function deleteSpaceAndRedirectAction(
  communityId: string,
  spaceId: string,
): Promise<void> {
  await Communities.deleteSpace({ communityId, spaceId }, await authHeaders());
  revalidateCommunity();
  redirect(`/communities/${communityId}/spaces`);
}

export async function reorderSpacesAction(communityId: string, ids: string[]): Promise<Space[]> {
  const spaces = await Communities.reorderSpaces({ communityId, ids }, await authHeaders());
  revalidateCommunity();
  return spaces;
}

export async function setSpaceTopicsAction(
  communityId: string,
  spaceId: string,
  topics: { id?: string; name: string }[],
): Promise<void> {
  await Communities.setSpaceTopics({ communityId, spaceId, topics }, await authHeaders());
  revalidateCommunity();
}

export async function addSpaceLinkAction(
  communityId: string,
  spaceId: string,
  contentId: string,
): Promise<void> {
  await Communities.addSpaceLink({ communityId, spaceId, contentId }, await authHeaders());
  revalidateCommunity();
}

export async function removeSpaceLinkAction(
  communityId: string,
  spaceId: string,
  linkId: string,
): Promise<void> {
  await Communities.removeSpaceLink({ communityId, spaceId, linkId }, await authHeaders());
  revalidateCommunity();
}

export async function reorderSpaceLinksAction(
  communityId: string,
  spaceId: string,
  ids: string[],
): Promise<void> {
  await Communities.reorderSpaceLinks({ communityId, spaceId, ids }, await authHeaders());
  revalidateCommunity();
}

export type SpaceMemberMove = "add" | "invite" | "approve" | "decline" | "remove";

export async function loadPendingPostsAction(
  communityId: string,
  page: number,
): Promise<QueuePage<QueueEntry>> {
  return serverApi.pendingPostsQueue(communityId, page);
}

export async function loadFlaggedAction(
  communityId: string,
  type: "post" | "comment",
  page: number,
): Promise<QueuePage<QueueEntry>> {
  return serverApi.flaggedQueue(communityId, type, page);
}

export async function loadFlaggedMessagesAction(
  communityId: string,
  page: number,
): Promise<QueuePage<MessageQueueEntry>> {
  return serverApi.flaggedMessagesQueue(communityId, page);
}

export async function searchLinkableContentAction(
  search: string,
): Promise<{ id: string; title: string; type: "course" | "download" | "community" | "event" }[]> {
  const page = await Content.listContent(
    {
      page: 1,
      pageSize: 20,
      sort: "title",
      search: search || undefined,
      type: "course,download,community",
    },
    await authHeaders(),
  );
  return page.rows;
}

export async function searchSpaceCandidatesAction(
  communityId: string,
  spaceId: string,
  search: string,
): Promise<{ id: string; name: string; email: string | null }[]> {
  const page = await Communities.listCommunityMembers(
    { communityId, page: 1, pageSize: 20, search: search || undefined, notInSpace: spaceId },
    await authHeaders(),
  );
  return page.rows.map((m) => ({ id: m.orgUserId, ...personLines(m, "Member") }));
}

export async function moveSpaceMemberAction(
  communityId: string,
  spaceId: string,
  orgUserId: string,
  move: SpaceMemberMove,
): Promise<void> {
  const headers = await authHeaders();
  const params = { communityId, spaceId, orgUserId };
  if (move === "add") await Communities.addCommunitySpaceMember(params, headers);
  else if (move === "invite") await Communities.inviteCommunitySpaceMember(params, headers);
  else if (move === "approve") await Communities.approveCommunitySpaceRequest(params, headers);
  else if (move === "decline") await Communities.declineCommunitySpaceRequest(params, headers);
  else await Communities.removeCommunitySpaceMember(params, headers);
  revalidateCommunity();
}

export type PostMove = "approve" | "remove" | "restore" | "dismiss";

export async function moderatePostAction(postId: string, move: PostMove): Promise<Refusal | null> {
  return refusable(async () => {
    const headers = await authHeaders();
    if (move === "approve") await Posts.approvePost({ postId }, headers);
    else if (move === "remove") await Posts.removePost({ postId }, headers);
    else if (move === "restore") await Posts.restorePost({ postId }, headers);
    else await Posts.resolvePostFlags({ postId, resolution: "dismissed" }, headers);
    revalidateCommunity();
  });
}

export async function moderateCommentAction(
  commentId: string,
  move: PostMove,
): Promise<Refusal | null> {
  return refusable(async () => {
    const headers = await authHeaders();
    if (move === "approve") await Discussion.approveComment({ commentId }, headers);
    else if (move === "remove") await Discussion.removeComment({ commentId }, headers);
    else if (move === "restore") await Discussion.restoreComment({ commentId }, headers);
    else await Discussion.resolveCommentFlags({ commentId, resolution: "dismissed" }, headers);
    revalidateCommunity();
  });
}

export async function dismissMessageFlagsAction(messageId: string): Promise<Refusal | null> {
  return refusable(async () => {
    await Chats.resolveMessageFlags({ messageId, resolution: "dismissed" }, await authHeaders());
    revalidateCommunity();
  });
}

export async function setChatLockedAction(
  chatId: string,
  locked: boolean,
): Promise<Refusal | null> {
  return refusable(async () => {
    const headers = await authHeaders();
    if (locked) await Chats.lockChat({ chatId }, headers);
    else await Chats.unlockChat({ chatId }, headers);
    revalidateCommunity();
  });
}

export async function replaceCommunityCategoriesAction(
  communityId: string,
  categories: NotificationCategory[],
): Promise<ListRefusal | null> {
  try {
    await Notifications.replaceCommunityNotificationCategories(
      { communityId, categories },
      await authHeaders(),
    );
  } catch (err) {
    const refusal = listRefusal(err);
    if (refusal) return refusal;
    throw err;
  }
  revalidateCommunity();
  return null;
}

export async function resetCommunityCategoriesAction(communityId: string): Promise<void> {
  await Notifications.resetCommunityNotificationCategories({ communityId }, await authHeaders());
  revalidateCommunity();
}
