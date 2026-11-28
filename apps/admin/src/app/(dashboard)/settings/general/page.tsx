import { serverApi } from "@/lib/api/server";
import { redirect } from "next/navigation";

import { getPermissions, requirePermission } from "@/lib/auth/server-permissions";
import { SettingsSurface } from "@/components/forms/settings-section";
import { defaultOrgRole, GIVABLE_ORG_ROLES } from "@/lib/org-roles";

import { GeneralView } from "./general-view";
import { TransferOwnership } from "./transfer-ownership";

export default async function GeneralSettingsPage() {
  if (!(await getPermissions()).has("organizations:read")) redirect("/settings/account");
  const { session, permissions } = await requirePermission("organizations:read");
  const { name, slug } = session.organization;
  const orgRoles = permissions.isOwner ? (await serverApi.listRoles(GIVABLE_ORG_ROLES)).rows : [];

  return (
    <SettingsSurface>
      <GeneralView name={name} slug={slug} canEdit={permissions.has("organizations:write")} />
      {permissions.isOwner ? (
        <TransferOwnership
          roles={orgRoles}
          defaultRoleKey={defaultOrgRole(orgRoles)?.key ?? orgRoles[0]?.key ?? ""}
        />
      ) : null}
    </SettingsSurface>
  );
}
