import { serverApi } from "@/lib/api/server";
import { requirePermission } from "@/lib/auth/server-permissions";
import { SettingsSurface } from "@/components/forms/settings-section";
import { defaultOrgRole, givableOrgRoles } from "@/lib/org-roles";

import { GeneralView } from "./general-view";
import { TransferOwnership } from "./transfer-ownership";

export default async function GeneralSettingsPage() {
  const { session, permissions } = await requirePermission("organizations:read");
  const { name, slug } = session.organization;
  const roles = permissions.isOwner ? await serverApi.listRoles() : [];
  const orgRoles = givableOrgRoles(roles);

  return (
    <SettingsSurface>
      <GeneralView name={name} slug={slug} canEdit={permissions.has("organizations:write")} />
      {permissions.isOwner ? (
        <TransferOwnership
          ownerEmail={session.user.email}
          roles={orgRoles}
          defaultRoleKey={defaultOrgRole(roles)?.key ?? orgRoles[0]?.key ?? ""}
        />
      ) : null}
    </SettingsSurface>
  );
}
