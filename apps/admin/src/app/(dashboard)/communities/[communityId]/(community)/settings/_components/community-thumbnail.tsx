"use client";

import { unstable_rethrow } from "next/navigation";
import { useRef, useState } from "react";
import { ImageIcon, Loader2, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";

import { SettingsSection } from "@/components/forms/settings-section";
import { Button } from "@/components/ui/button";
import { AssetPickerDialog } from "@/app/(dashboard)/media/_components/asset-picker-dialog";
import { confirmAssetAction, requestUploadAction } from "@/app/(dashboard)/media/actions";
import { putToStorage } from "@/app/(dashboard)/media/upload-to-storage";
import { isRefusal, UNREACHABLE } from "@/lib/api/refusal";
import type { Asset } from "@/lib/api/types";

import { updateCommunityAction } from "../../../../actions";

export function CommunityThumbnail({
  communityId,
  assetId,
  url,
}: {
  communityId: string;
  assetId: string | null;
  url: string | null;
}) {
  const [preview, setPreview] = useState<{ id: string; url: string } | null>(
    assetId && url ? { id: assetId, url } : null,
  );
  const [pickerOpen, setPickerOpen] = useState(false);
  const [busy, setBusy] = useState<"upload" | "save" | null>(null);
  const [progress, setProgress] = useState(0);
  const fileInput = useRef<HTMLInputElement>(null);

  async function save(next: { id: string; url: string } | null) {
    const rollback = preview;
    setPreview(next);
    setBusy("save");
    try {
      const saved = await updateCommunityAction(communityId, {
        thumbnailAssetId: next?.id ?? null,
      });
      if (isRefusal(saved)) {
        setPreview(rollback);
        toast.error("Couldn't save", { description: saved.refused });
        return;
      }
      toast.success(next ? "Thumbnail updated" : "Thumbnail removed");
    } catch (e) {
      unstable_rethrow(e);
      setPreview(rollback);
      toast.error("Couldn't save", { description: UNREACHABLE });
    } finally {
      setBusy(null);
    }
  }

  async function onSelect(asset: Asset) {
    setPickerOpen(false);
    if (!asset.url) {
      toast.error("Couldn't use that file", { description: `${asset.filename} cannot be shown` });
      return;
    }
    await save({ id: asset.id, url: asset.url });
  }

  async function onUpload(file: File) {
    if (!file.type.startsWith("image/")) {
      toast.error("Pick an image file");
      return;
    }
    setBusy("upload");
    setProgress(0);
    try {
      const ticket = await requestUploadAction({
        filename: file.name,
        contentType: file.type,
        contentId: communityId,
      });
      if (isRefusal(ticket)) throw new Error(ticket.refused);
      await putToStorage(ticket.uploadUrl, ticket.headers, file, setProgress);
      const asset = await confirmAssetAction(ticket.asset.id);
      if (isRefusal(asset)) throw new Error(asset.refused);
      if (!asset.url) throw new Error(`${file.name} has not finished uploading`);
      await save({ id: asset.id, url: asset.url });
    } catch (err) {
      unstable_rethrow(err);
      toast.error("Upload failed", { description: (err as Error).message });
      setBusy(null);
    }
  }

  const disabled = busy !== null;

  return (
    <SettingsSection
      title="Thumbnail"
      description="The image members see for this community. Upload a new one or use an image from your media library."
    >
      <div className="flex flex-col gap-4">
        <div className="relative grid aspect-video w-56 shrink-0 place-items-center overflow-hidden rounded-card border border-line bg-well">
          {preview ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={preview.url} alt="" className="size-full object-cover" />
          ) : (
            <ImageIcon className="size-6 text-ink-4" aria-hidden />
          )}
          {busy === "upload" && (
            <div className="absolute inset-0 grid place-items-center gap-2 bg-surface/80 text-sm text-ink-3 tabular-nums">
              <Loader2 className="size-4 animate-spin" />
              {Math.round(progress * 100)}%
            </div>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <input
            ref={fileInput}
            type="file"
            name="thumbnail"
            accept="image/*"
            aria-label="Upload thumbnail"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void onUpload(file);
            }}
          />
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={disabled}
            onClick={() => fileInput.current?.click()}
          >
            <Upload />
            Upload
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={disabled}
            onClick={() => setPickerOpen(true)}
          >
            <ImageIcon />
            Choose from library
          </Button>
          {preview && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={disabled}
              onClick={() => void save(null)}
            >
              <Trash2 />
              Remove
            </Button>
          )}
        </div>
        <AssetPickerDialog
          open={pickerOpen}
          kind="image"
          onOpenChange={setPickerOpen}
          onSelect={onSelect}
          contentId={communityId}
        />
      </div>
    </SettingsSection>
  );
}
