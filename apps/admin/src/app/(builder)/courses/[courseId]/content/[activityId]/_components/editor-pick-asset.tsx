"use client";

/**
 * The editor's library picker, host side. The editor contract's `pickAsset` is
 * a plain promise — the editor asks for a `{ kind }` and awaits an asset — so
 * this bridges that imperative shape to a declaratively-rendered dialog: a call
 * parks its `resolve` in state, the dialog renders, and selecting (or closing)
 * settles the promise.
 *
 * The returned `url` is the staff library URL, for display in the editing
 * session; the durable reference is `id`, which the editor persists on the
 * media node (see `editor-upload.ts`).
 */

import { useCallback, useState, type ReactNode } from "react";
import { toast } from "sonner";
import type { EditorMediaKind, UploadedEditorFile } from "@headless-lms/editor";

import { AssetPickerDialog } from "@/app/(dashboard)/media/_components/asset-picker-dialog";
import type { Asset } from "@/lib/api/types";

interface PickRequest {
  kind: EditorMediaKind;
  resolve: (file: UploadedEditorFile | null) => void;
}

export function useAssetPicker(contentId: string): {
  pickAsset: (opts: { kind: EditorMediaKind }) => Promise<UploadedEditorFile | null>;
  picker: ReactNode;
} {
  const [request, setRequest] = useState<PickRequest | null>(null);

  const pickAsset = useCallback(
    (opts: { kind: EditorMediaKind }) =>
      new Promise<UploadedEditorFile | null>((resolve) => {
        setRequest({ kind: opts.kind, resolve });
      }),
    [],
  );

  const settle = useCallback(
    (file: UploadedEditorFile | null) => {
      request?.resolve(file);
      setRequest(null);
    },
    [request],
  );

  const onSelect = useCallback(
    (asset: Asset) => {
      if (!asset.url || !asset.delivery) {
        toast.error("Couldn't open that file", { description: asset.filename });
        settle(null);
        return;
      }
      settle({
        id: asset.id,
        name: asset.filename,
        size: asset.size,
        type: asset.contentType,
        url: asset.url,
        delivery: asset.delivery,
        downloadUrl: asset.downloadUrl,
      });
    },
    [settle],
  );

  const kind = request?.kind ?? "image";
  const picker = (
    <AssetPickerDialog
      open={!!request}
      kind={kind === "file" ? undefined : kind}
      downloadable={kind === "file" ? true : undefined}
      onOpenChange={(open) => {
        if (!open) settle(null);
      }}
      onSelect={onSelect}
      contentId={contentId}
    />
  );

  return { pickAsset, picker };
}
