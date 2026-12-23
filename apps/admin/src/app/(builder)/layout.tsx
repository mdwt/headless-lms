import type { ReactNode } from "react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { LibrarySessionProvider } from "@/app/(dashboard)/media/library-session-provider";
import { getServerSession } from "@/lib/auth/server-session";
import { getMyPermissions } from "@/lib/auth/server-permissions";
import { PermissionsProvider } from "@/lib/auth/permissions-context";
import { SessionProvider } from "@/lib/auth/session-context";

export async function generateMetadata(): Promise<Metadata> {
  const session = await getServerSession();
  const org = session?.organization?.name?.trim();
  return { title: org ? `${org} - headless-lms` : "headless-lms" };
}

export default async function BuilderLayout({ children }: { children: ReactNode }) {
  const session = await getServerSession();
  if (!session) redirect("/login");
  if (session.status !== "authenticated") redirect("/onboarding");

  const permissions = await getMyPermissions();
  const owner = `${session.user.id} ${session.organization!.id}`;

  return (
    <SessionProvider session={session}>
      <PermissionsProvider permissions={permissions}>
        <LibrarySessionProvider key={owner} owner={owner} trayClassName="max-lg:bottom-21">
          {children}
        </LibrarySessionProvider>
      </PermissionsProvider>
    </SessionProvider>
  );
}
