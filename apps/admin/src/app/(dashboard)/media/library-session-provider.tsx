"use client";

import { createContext, useContext, useState, useSyncExternalStore, type ReactNode } from "react";

import { useWarnBeforeUnload } from "@/lib/use-warn-before-unload";

import { UploadTray } from "./_components/upload-tray";
import { listAssetsAction } from "./actions";
import { createLibrarySession, type LibraryCalls, type LibrarySession } from "./library-session";
import { backgroundCalls } from "./upload-to-storage";

const CALLS: LibraryCalls = { ...backgroundCalls, list: listAssetsAction };

let held: { owner: string; session: LibrarySession } | null = null;

function sessionOf(owner: string): LibrarySession {
  if (typeof window === "undefined") return createLibrarySession(CALLS);
  if (held?.owner !== owner) {
    const previous = held?.session;
    if (previous) queueMicrotask(() => void previous.close());
    held = { owner, session: createLibrarySession(CALLS) };
  }
  return held.session;
}

const LibrarySessionContext = createContext<LibrarySession | null>(null);

export function LibrarySessionProvider({
  owner,
  trayClassName,
  children,
}: {
  owner: string;
  trayClassName?: string;
  children: ReactNode;
}) {
  const [session] = useState(() => sessionOf(owner));
  return (
    <LibrarySessionContext value={session}>
      {children}
      <Uploads session={session} trayClassName={trayClassName} />
    </LibrarySessionContext>
  );
}

export function useLibrarySession(): LibrarySession {
  const session = useContext(LibrarySessionContext);
  if (!session) throw new Error("useLibrarySession needs a LibrarySessionProvider above it");
  return session;
}

function Uploads({ session, trayClassName }: { session: LibrarySession; trayClassName?: string }) {
  const { uploads, isTrayCollapsed } = useSyncExternalStore(
    session.subscribe,
    session.state,
    session.state,
  );
  useWarnBeforeUnload(uploads.some((upload) => upload.status === "uploading"));
  return (
    <UploadTray
      uploads={uploads}
      isCollapsed={isTrayCollapsed}
      onCollapse={session.collapseTray}
      onDismiss={session.dismiss}
      className={trayClassName}
    />
  );
}
