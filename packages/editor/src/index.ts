// The swappable-editor contract, published as `@headless-lms/editor`.
// Types only — no editor code, no runtime deps. React-bound, so it is a
// separate entry: the server imports the package root and must never import
// this one (lint-enforced). An installation picks its editor by assigning a
// package's default export to this interface in one convention file (the
// admin app's `editor.config.tsx`); a non-conforming editor fails typecheck
// at that file.
import type { ComponentType, ReactNode } from "react";

/** The kind of media slot being filled. Editor vocabulary — a host maps these
 *  onto its own asset taxonomy. */
export type EditorMediaKind = "image" | "video" | "audio" | "file";

export type AssetLinkStatus = "processing" | "ready" | "failed";

export interface AssetLink {
  /** Absent means `ready`. */
  status?: AssetLinkStatus;
  /** Null while the asset is `processing`, and when it `failed`. */
  url: string | null;
  delivery: "file" | "hls" | null;
  /** How far a `processing` video is, 0 to 100, when the host knows. */
  percent?: number | null;
  /** Why it `failed`, for the author, when the host knows. */
  reason?: string | null;
}

/** Result of a host-side media upload, referenced from editor content. */
export interface UploadedEditorFile extends AssetLink {
  /** Host-side asset id ("" if the host doesn't track assets). */
  id: string;
  name: string;
  size: number;
  type: string;
}

export type UploadNotReadyCode = "upload_processing" | "upload_unconfirmed";

export interface UploadNotReadyError extends Error {
  code: UploadNotReadyCode;
}

export type AssetUrls = Readonly<Record<string, AssetLink>>;

export type EditorSlot = "toolbar" | "blocks";

export interface PageEditorProps {
  /** The stored editor config blob, verbatim. `null`/invalid → start empty. */
  initialConfig: unknown;
  /**
   * The links of the assets the content uses. The host passes a new map when a
   * `processing` asset moves on; the editor shows the change without reporting
   * an edit.
   */
  assetUrls: AssetUrls;
  onSave: (config: unknown) => Promise<void>;
  /**
   * Fired with the current config on every edit. Lets the host own the save
   * UI (header save button, autosave, dirty indicator) instead of the editor
   * rendering its own chrome.
   */
  onChange?: (config: unknown) => void;
  /**
   * Resolves once the host can link the file: a video as soon as it is
   * `processing`, everything else when it is `ready`.
   */
  uploadFile?: (
    file: File,
    opts: {
      kind: EditorMediaKind;
      onProgress?: (fraction: number) => void;
      onStage?: (stage: "uploading" | "processing", percent?: number | null) => void;
      signal?: AbortSignal;
    },
  ) => Promise<UploadedEditorFile>;
  /**
   * Host-provided picker over the host's existing media, letting authors reuse
   * an already-uploaded asset instead of uploading a new copy. The host owns
   * the picker UI (a dialog, typically) and resolves `null` when the author
   * cancels. Editors that support media offer a "library" affordance only when
   * this is supplied.
   */
  pickAsset?: (opts: { kind: EditorMediaKind }) => Promise<UploadedEditorFile | null>;
  slots?: Partial<Record<EditorSlot, HTMLElement | null>>;
}

export interface EditorModule {
  /** Client component. Entry file must have 'use client'. */
  Editor: ComponentType<PageEditorProps>;
  Renderer: ComponentType<{ config: unknown; assetUrls: AssetUrls }>;
  validate?: (config: unknown) => { ok: true } | { ok: false; errors: string[] };
  assetIds: (config: unknown) => string[];
  slots?: readonly EditorSlot[];
  meta: {
    /** Unique identifier for this editor's config format, stored with every
     *  config. Renderers refuse configs of a foreign type. */
    type: string;
    /** Bump on breaking changes to the config shape; a version mismatch is
     *  treated the same as a foreign type. */
    version?: number;
  };
}

/** One media playback fact emitted by an editor's rendered media node. */
export interface MediaTrackingEvent {
  assetId: string;
  kind: "play" | "pause" | "timeupdate" | "seeked" | "ended";
  /** Current playback position, seconds. */
  seconds: number;
  /** Media duration as the player measured it; null until known. */
  duration: number | null;
}

/** Host-provided callbacks for media playback: facts out, resume in. */
export interface MediaTracking {
  onEvent?: (event: MediaTrackingEvent) => void;
  /** Resume point for an asset, seconds. */
  startPosition?: (assetId: string) => number | undefined;
}

/**
 * Client-side media companion to EditorModule. Shipped as its own entry (and
 * its own swap-point config file in the host app) so routes that only play
 * content don't bundle the editor.
 */
export interface EditorMediaModule {
  /** Client component putting MediaTracking callbacks into context for media islands. */
  MediaProvider: ComponentType<MediaTracking & { children: ReactNode }>;
}
