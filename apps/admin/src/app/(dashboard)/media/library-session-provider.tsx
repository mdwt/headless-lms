"use client";

import { createContext, useContext, useState, useSyncExternalStore, type ReactNode } from "react";

import { useWarnBeforeUnload } from "@/lib/use-warn-before-unload";

import { UploadTray } from "./_components/upload-tray";
import { getAssetAction, listAssetsAction } from "./actions";
import { createLibrarySession, type LibraryCalls, type LibrarySession } from "./library-session";
import { uploadToLibrary, waitUntilReady } from "./upload-to-storage";

const CALLS: LibraryCalls = {
  send: uploadToLibrary,
  wait: waitUntilReady,
  list: listAssetsAction,
  read: getAssetAction,
};

let held: { owner: string; session: LibrarySession } | null = null;

function sessionOf(owner: string): LibrarySession {
  if (typeof window === "undefined") return createLibrarySession(CALLS);
  if (held?.owner !== owner) {
    held?.session.close();
    held = { owner, session: createLibrarySession(CALLS) };
  }
  return held.session;
}

const LibrarySessionContext = createContext<LibrarySession | null>(null);

export function LibrarySessionProvider({
  owner,
  children,
}: {
  owner: string;
  children: ReactNode;
}) {
  const [session] = useState(() => sessionOf(owner));
  return (
    <LibrarySessionContext value={session}>
      {children}
      <Uploads session={session} />
    </LibrarySessionContext>
  );
}

export function useLibrarySession(): LibrarySession {
  const session = useContext(LibrarySessionContext);
  if (!session) throw new Error("useLibrarySession needs a LibrarySessionProvider above it");
  return session;
}

function Uploads({ session }: { session: LibrarySession }) {
  const { uploads } = useSyncExternalStore(session.subscribe, session.state, session.state);
  useWarnBeforeUnload(uploads.some((upload) => upload.status === "uploading"));
  return <UploadTray uploads={uploads} onDismiss={session.dismiss} />;
}
