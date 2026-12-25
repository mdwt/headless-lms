"use client";

import {
  createContext,
  useContext,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";

import { useWarnBeforeUnload } from "@/lib/use-warn-before-unload";

import { UploadTray } from "./_components/upload-tray";
import { listAssetsAction } from "./actions";
import {
  countSending,
  createLibrarySession,
  type LibraryCalls,
  type LibrarySession,
} from "./library-session";
import { backgroundCalls, followedUploads } from "./upload-to-storage";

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

export function useUploads() {
  const session = useLibrarySession();
  return useMemo(() => followedUploads(session), [session]);
}

function Uploads({ session }: { session: LibrarySession }) {
  const state = useSyncExternalStore(session.subscribe, session.state, session.state);
  useWarnBeforeUnload(countSending(state) > 0);
  return (
    <UploadTray
      uploads={state.uploads}
      offers={state.offers}
      isCollapsed={state.isTrayCollapsed}
      onCollapse={session.collapseTray}
      onDismiss={session.dismiss}
      onWithdraw={session.withdraw}
    />
  );
}
