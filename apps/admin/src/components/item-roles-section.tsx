import "server-only";

import { serverApi } from "@/lib/api/server";
import type { ContentType } from "@/lib/api/types";
import { requirePermission } from "@/lib/auth/server-permissions";
import { personLines } from "@/lib/format";
import { ROLE_CATALOGUE_SIZE } from "@/lib/org-roles";
import { parseListParams, type SearchParamsInput } from "@/lib/table/parse-list-params";

import { ItemRolesPanel } from "./item-roles-panel";

export const ITEM_ROLES_PAGE_SIZE = 20;

export async function ItemRolesSection({
  contentId,
  contentType,
  contentNoun,
  searchParams,
}: {
  contentId: string;
  contentType: ContentType;
  contentNoun: string;
  searchParams: SearchParamsInput;
}) {
  const { permissions } = await requirePermission("people:read");
  const canWrite = permissions.has("people:write");
  const params = parseListParams(searchParams, { pageSize: ITEM_ROLES_PAGE_SIZE });
  const [page, roles] = await Promise.all([
    serverApi.rolesOn(contentId, params),
    permissions.has("roles:read")
      ? serverApi
          .listRoles({ level: contentType, givable: "true", pageSize: ROLE_CATALOGUE_SIZE })
          .then((roles) => roles.rows)
      : Promise.resolve([]),
  ]);
  const rows = page.rows.map((a) => ({
    orgUserId: a.person.id,
    ...personLines(a.person),
    roleKey: a.roleKey,
    roleName: a.roleName,
    hasCommunityAccess: a.hasCommunityAccess,
  }));

  return (
    <ItemRolesPanel
      contentId={contentId}
      contentType={contentType}
      contentNoun={contentNoun}
      rows={rows}
      total={page.total}
      pageSize={ITEM_ROLES_PAGE_SIZE}
      roles={roles}
      canWrite={canWrite}
    />
  );
}
