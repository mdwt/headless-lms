"use client";

import { useState, useSyncExternalStore, type ReactNode } from "react";
import { useRouter } from "next/navigation";

import { countSending } from "@/app/(dashboard)/media/library-session";
import { useLibrarySession } from "@/app/(dashboard)/media/library-session-provider";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { signOut } from "@/lib/auth/client";

function warningFor(sending: number): string {
  if (sending === 0) return "The upload has finished.";
  return sending === 1
    ? "A file is still uploading. Signing out stops the upload, and you will need to upload the file again."
    : `${sending} files are still uploading. Signing out stops the uploads, and you will need to upload the files again.`;
}

function leavingWith(stopping: number): string {
  if (stopping === 0) return "Signing out.";
  return stopping === 1
    ? "Stopping the upload and signing out."
    : `Stopping ${stopping} uploads and signing out.`;
}

export function useSignOut(): { ask: () => void; pending: boolean; dialog: ReactNode } {
  const router = useRouter();
  const session = useLibrarySession();
  const count = () => countSending(session.state());
  const sending = useSyncExternalStore(session.subscribe, count, count);
  const [confirming, setConfirming] = useState(false);
  const [stopping, setStopping] = useState<number | null>(null);
  const pending = stopping !== null;

  async function leave() {
    setStopping(count());
    await session.close();
    await signOut();
    router.replace("/login");
  }

  return {
    ask: () => (count() > 0 ? setConfirming(true) : void leave()),
    pending,
    dialog: (
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Sign out"
        description={
          <>
            {!pending && warningFor(sending)}
            <span role="status">{pending && leavingWith(stopping)}</span>
          </>
        }
        confirmLabel="Sign out"
        pending={pending}
        onConfirm={() => void leave()}
      />
    ),
  };
}
