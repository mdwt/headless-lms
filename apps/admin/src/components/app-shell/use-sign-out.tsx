"use client";

import { useState, useSyncExternalStore, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { countSending } from "@/app/(dashboard)/media/library-session";
import { useLibrarySession } from "@/app/(dashboard)/media/library-session-provider";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { UNREACHABLE } from "@/lib/api/refusal";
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

function stayingWithout(stopped: number): string {
  if (stopped === 0) return "Signing out did not finish.";
  return stopped === 1
    ? "Signing out did not finish. The upload was stopped."
    : `Signing out did not finish. ${stopped} uploads were stopped.`;
}

async function signOutFailure(): Promise<string | null> {
  try {
    const { error } = await signOut();
    return error ? error.message || UNREACHABLE : null;
  } catch {
    return UNREACHABLE;
  }
}

export function useSignOut(): { ask: () => void; pending: boolean; dialog: ReactNode } {
  const router = useRouter();
  const session = useLibrarySession();
  const count = () => countSending(session.state());
  const sending = useSyncExternalStore(session.subscribe, count, count);
  const [confirming, setConfirming] = useState(false);
  const [attempt, setAttempt] = useState<{ stopped: number; hasFailed: boolean } | null>(null);
  const pending = attempt?.hasFailed === false;

  async function leave() {
    const stopped = count();
    setAttempt({ stopped, hasFailed: false });
    await session.close();
    const failure = await signOutFailure();
    if (failure === null) {
      router.replace("/login");
      return;
    }
    session.reopen();
    setAttempt({ stopped, hasFailed: true });
    toast.error("Couldn't sign out", { description: failure });
  }

  function ask() {
    if (count() === 0) return void leave();
    setAttempt(null);
    setConfirming(true);
  }

  const isAsking = !attempt || sending > 0;

  return {
    ask,
    pending,
    dialog: (
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Sign out"
        description={
          <>
            {!pending && (isAsking ? warningFor(sending) : stayingWithout(attempt.stopped))}
            <span role="status">{pending && leavingWith(attempt.stopped)}</span>
          </>
        }
        confirmLabel="Sign out"
        pending={pending}
        onConfirm={() => void leave()}
      />
    ),
  };
}
