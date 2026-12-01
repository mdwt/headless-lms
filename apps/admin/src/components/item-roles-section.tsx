import "server-only";

import { serverApi } from "@/lib/api/server";
import type { ContentType } from "@/lib/api/types";
import { requirePermission } from "@/lib/auth/server-permissions";
import { personLines } from "@/lib/format";

import { ItemRolesPanel } from "./item-roles-panel";

export async function ItemRolesSection({
  contentId,
  contentType,
  contentNoun,
}: {
  contentId: string;
  contentType: ContentType;
  contentNoun: string;
}) {
  const { permissions } = await requirePermission("people:read");
  const canWrite = permissions.has("people:write");
  const [holders, roles] = await Promise.all([
    serverApi.roleHolders(contentId),
    permissions.has("roles:read") ? serverApi.listRoles() : Promise.resolve([]),
  ]);
  const rows = holders.rows.map((a) => ({
    orgUserId: a.orgUserId,
    ...personLines(a),
    roleKey: a.roleKey,
    roleName: a.roleName,
  }));
  const memberIds =
    contentType === "community"
      ? holders.rows.filter((a) => a.communityMember === true).map((a) => a.orgUserId)
      : null;

  return (
    <ItemRolesPanel
      contentId={contentId}
      contentType={contentType}
      contentNoun={contentNoun}
      rows={rows}
      roles={roles}
      canWrite={canWrite}
      memberIds={memberIds}
    />
  );
}
