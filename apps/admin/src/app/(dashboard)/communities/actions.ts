"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { Chats, Communities, Content, Discussion, Notifications, Posts } from "@headless-lms/sdk";

import { serverApi } from "@/lib/api/server";
import { refusable, refusableValue, refusalOf, type Refusal } from "@/lib/api/refusal";
import { authHeaders } from "@/lib/api/server-call";
import { getPermissions } from "@/lib/auth/server-permissions";
import { personLines } from "@/lib/format";
import { listRefusal, type ListRefusal } from "@/components/notification-categories/problems";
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
}): Promise<Community | Refusal> {
  return refusableValue(async () => {
    const community = await Communities.createCommunity(input, await authHeaders());
    revalidatePath("/communities");
    return community;
  });
}

export async function updateCommunityAction(
  communityId: string,
  patch: CommunityPatch,
): Promise<Community | Refusal> {
  return refusableValue(async () => {
    const community = await Communities.updateCommunity(
      { communityId, ...patch },
      await authHeaders(),
    );
    revalidateCommunity();
    return community;
  });
}

export async function setCommunityPublishedAction(
  communityId: string,
  status: CommunityStatus,
): Promise<Refusal | null> {
  return refusable(async () => {
    await Communities.updateCommunity({ communityId, status }, await authHeaders());
    revalidateCommunity();
  });
}

export async function deleteCommunityAction(communityId: string): Promise<Refusal | null> {
  return refusable(async () => {
    await Communities.deleteCommunity({ communityId }, await authHeaders());
    revalidatePath("/communities");
  });
}

export async function deleteCommunityAndRedirectAction(
  communityId: string,
): Promise<Refusal | null> {
  const refusal = await refusable(async () => {
    await Communities.deleteCommunity({ communityId }, await authHeaders());
  });
  if (refusal) return refusal;
  revalidatePath("/communities");
  redirect("/communities");
}

export async function patchDmSettingsAction(
  communityId: string,
  patch: Partial<DmSettings>,
): Promise<DmSettings | Refusal> {
  return refusableValue(async () => {
    const community = await Communities.updateCommunity(
      { communityId, settings: patch },
      await authHeaders(),
    );
    revalidateCommunity();
    return community.settings.dm;
  });
}

export async function patchDigestScheduleAction(
  communityId: string,
  digest: DigestSchedule | null,
): Promise<DigestSchedule | null | Refusal> {
  return refusableValue(async () => {
    const community = await Communities.updateCommunity(
      { communityId, settings: { digest } },
      await authHeaders(),
    );
    revalidateCommunity();
    return community.settings.digest;
  });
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
): Promise<Space | Refusal> {
  return refusableValue(async () => {
    const space = await Communities.createSpace({ communityId, ...input }, await authHeaders());
    revalidateCommunity();
    return space;
  });
}

export async function updateSpaceAction(
  spaceId: string,
  patch: SpaceInput,
): Promise<Space | Refusal> {
  return refusableValue(async () => {
    const space = await Communities.updateSpace({ spaceId, ...patch }, await authHeaders());
    revalidateCommunity();
    return space;
  });
}

export async function deleteSpaceAndRedirectAction(
  communityId: string,
  spaceId: string,
): Promise<Refusal | null> {
  const refusal = await refusable(async () => {
    await Communities.deleteSpace({ spaceId }, await authHeaders());
  });
  if (refusal) return refusal;
  revalidateCommunity();
  redirect(`/communities/${communityId}/spaces`);
}

export async function reorderSpacesAction(
  communityId: string,
  ids: string[],
): Promise<Space[] | Refusal> {
  return refusableValue(async () => {
    const spaces = await Communities.reorderSpaces({ communityId, ids }, await authHeaders());
    revalidateCommunity();
    return spaces;
  });
}

export async function setSpaceTopicsAction(
  spaceId: string,
  topics: { id?: string; name: string }[],
): Promise<Refusal | null> {
  return refusable(async () => {
    await Communities.setSpaceTopics({ spaceId, topics }, await authHeaders());
    revalidateCommunity();
  });
}

export async function addSpaceLinkAction(
  spaceId: string,
  contentId: string,
): Promise<Refusal | null> {
  return refusable(async () => {
    await Communities.addSpaceLink({ spaceId, contentId }, await authHeaders());
    revalidateCommunity();
  });
}

export async function removeSpaceLinkAction(
  spaceId: string,
  linkId: string,
): Promise<Refusal | null> {
  return refusable(async () => {
    await Communities.removeSpaceLink({ spaceId, linkId }, await authHeaders());
    revalidateCommunity();
  });
}

export async function reorderSpaceLinksAction(
  spaceId: string,
  ids: string[],
): Promise<Refusal | null> {
  return refusable(async () => {
    await Communities.reorderSpaceLinks({ spaceId, ids }, await authHeaders());
    revalidateCommunity();
  });
}

export type SpaceMemberMove = "add" | "invite" | "approve" | "decline" | "remove";

export async function loadPendingPostsAction(
  communityId: string,
  page: number,
): Promise<QueuePage<QueueEntry> | Refusal> {
  return refusableValue(() => serverApi.pendingPostsQueue(communityId, page));
}

export async function loadFlaggedAction(
  communityId: string,
  type: "post" | "comment",
  page: number,
): Promise<QueuePage<QueueEntry> | Refusal> {
  return refusableValue(() => serverApi.flaggedQueue(communityId, type, page));
}

export async function loadFlaggedMessagesAction(
  communityId: string,
  page: number,
): Promise<QueuePage<MessageQueueEntry> | Refusal> {
  return refusableValue(() => serverApi.flaggedMessagesQueue(communityId, page));
}

const LINKABLE = [
  ["course", "courses:read"],
  ["download", "downloads:read"],
  ["community", "communities:read"],
] as const;

export async function searchLinkableContentAction(
  search: string,
): Promise<
  { id: string; title: string; type: "course" | "download" | "community" | "event" }[] | Refusal
> {
  const permissions = await getPermissions();
  const types = LINKABLE.filter(([, permission]) => permissions.anywhere(permission)).map(
    ([type]) => type,
  );
  if (types.length === 0) return [];
  return refusableValue(async () => {
    const page = await Content.listContent(
      {
        page: 1,
        pageSize: 20,
        sort: "title",
        search: search || undefined,
        type: types.join(","),
      },
      await authHeaders(),
    );
    return page.rows;
  });
}

export async function searchSpaceCandidatesAction(
  communityId: string,
  spaceId: string,
  search: string,
): Promise<{ id: string; name: string; email: string | null }[] | Refusal> {
  return refusableValue(async () => {
    const page = await Communities.listCommunityMemberContacts(
      { communityId, page: 1, pageSize: 20, search: search || undefined, notInSpace: spaceId },
      await authHeaders(),
    );
    return page.rows.map((m) => ({ id: m.orgUserId, ...personLines(m, "Member") }));
  });
}

export async function moveSpaceMemberAction(
  spaceId: string,
  orgUserId: string,
  move: SpaceMemberMove,
): Promise<Refusal | null> {
  const refusal = await refusable(async () => {
    const headers = await authHeaders();
    const params = { spaceId, orgUserId };
    if (move === "add") await Communities.addSpaceMember(params, headers);
    else if (move === "invite") await Communities.inviteSpaceMember(params, headers);
    else if (move === "approve") await Communities.approveSpaceRequest(params, headers);
    else if (move === "decline") await Communities.declineSpaceRequest(params, headers);
    else await Communities.removeSpaceMember(params, headers);
  });
  if (!refusal) revalidateCommunity();
  return refusal;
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
): Promise<ListRefusal | Refusal | null> {
  try {
    await Notifications.replaceCommunityNotificationCategories(
      { communityId, categories },
      await authHeaders(),
    );
  } catch (err) {
    const refusal = listRefusal(err) ?? refusalOf(err);
    if (refusal) return refusal;
    throw err;
  }
  revalidateCommunity();
  return null;
}

export async function resetCommunityCategoriesAction(communityId: string): Promise<Refusal | null> {
  return refusable(async () => {
    await Notifications.resetCommunityNotificationCategories({ communityId }, await authHeaders());
    revalidateCommunity();
  });
}
