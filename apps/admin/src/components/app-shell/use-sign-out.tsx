"use client";

import { useState, useSyncExternalStore, type ReactNode } from "react";
import { useRouter } from "next/navigation";

import { useLibrarySession } from "@/app/(dashboard)/media/library-session-provider";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { signOut } from "@/lib/auth/client";

function warningFor(sending: number): string {
  if (sending === 0) return "The upload has finished.";
  return sending === 1
    ? "A file is still uploading. Signing out stops the upload, and you will need to upload the file again."
    : `${sending} files are still uploading. Signing out stops the uploads, and you will need to upload the files again.`;
}

export function useSignOut(): { ask: () => void; pending: boolean; dialog: ReactNode } {
  const router = useRouter();
  const session = useLibrarySession();
  const countSending = () =>
    session.state().uploads.filter((upload) => upload.status === "uploading").length;
  const sending = useSyncExternalStore(session.subscribe, countSending, countSending);
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);

  async function leave() {
    setPending(true);
    await session.close();
    await signOut();
    router.replace("/login");
  }

  return {
    ask: () => (countSending() > 0 ? setConfirming(true) : void leave()),
    pending,
    dialog: (
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Sign out"
        description={warningFor(sending)}
        confirmLabel="Sign out"
        pending={pending}
        onConfirm={() => void leave()}
      />
    ),
  };
}
