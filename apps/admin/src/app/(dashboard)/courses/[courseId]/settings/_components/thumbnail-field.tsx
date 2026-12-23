"use client";

/**
 * Settings → Thumbnail: pick the course's cover, either by uploading a new
 * image or by linking one already in the media library. Nothing is copied —
 * the course stores the asset id. The course's thumbnail URL stays the same
 * when the image changes, so a newly picked image previews through its own
 * library URL.
 */

import { unstable_rethrow } from "next/navigation";
import { useRef, useState } from "react";
import { ImageIcon, Loader2, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";

import { SettingsSection } from "@/components/forms/settings-section";
import { Button } from "@/components/ui/button";
import { AssetPickerDialog } from "@/app/(dashboard)/media/_components/asset-picker-dialog";
import { showUploadRefusal } from "@/app/(dashboard)/media/upload-refusal";
import { useUploads } from "@/app/(dashboard)/media/library-session-provider";
import { isRefusal, UNREACHABLE } from "@/lib/api/refusal";
import type { Asset } from "@/lib/api/types";

import { setCourseThumbnailAction } from "../actions";

export function ThumbnailField({
  courseId,
  assetId,
  url,
}: {
  courseId: string;
  assetId: string | null;
  /** The course's thumbnail URL, as the course read served it. */
  url: string | null;
}) {
  const [preview, setPreview] = useState<{ id: string; url: string } | null>(
    assetId && url ? { id: assetId, url } : null,
  );
  const [pickerOpen, setPickerOpen] = useState(false);
  const { uploadToLibrary } = useUploads();
  const [busy, setBusy] = useState<"upload" | "save" | null>(null);
  const [progress, setProgress] = useState(0);
  const fileInput = useRef<HTMLInputElement>(null);

  async function save(next: { id: string; url: string } | null) {
    const rollback = preview;
    setPreview(next);
    setBusy("save");
    try {
      const refusal = await setCourseThumbnailAction(courseId, next?.id ?? null);
      if (refusal) {
        setPreview(rollback);
        toast.error("Could not save", { description: refusal.refused });
        return;
      }
      toast.success(next ? "Thumbnail updated" : "Thumbnail removed");
    } catch (e) {
      unstable_rethrow(e);
      setPreview(rollback);
      toast.error("Could not save", { description: UNREACHABLE });
    } finally {
      setBusy(null);
    }
  }

  async function onSelect(asset: Asset) {
    setPickerOpen(false);
    try {
      if (!asset.url) throw new Error(`${asset.filename} cannot be shown`);
      await save({ id: asset.id, url: asset.url });
    } catch (err) {
      unstable_rethrow(err);
      toast.error("Couldn't use that file", { description: (err as Error).message });
    }
  }

  async function onUpload(file: File) {
    if (!file.type.startsWith("image/")) {
      toast.error("Pick an image file");
      return;
    }
    setBusy("upload");
    setProgress(0);
    try {
      const asset = await uploadToLibrary(file, { contentId: courseId, onProgress: setProgress });
      if (isRefusal(asset) || !asset.url) {
        showUploadRefusal(
          isRefusal(asset) ? asset : { refused: `${file.name} has not finished uploading` },
          `course-${courseId}`,
        );
        setBusy(null);
        return;
      }
      await save({ id: asset.id, url: asset.url });
    } catch (err) {
      unstable_rethrow(err);
      toast.error("Upload failed", { description: UNREACHABLE });
      setBusy(null);
    }
  }

  const uploading = busy === "upload";
  const disabled = busy !== null;

  return (
    <SettingsSection
      title="Thumbnail"
      description="The cover image for this course. Upload a new one or link an image already in your media library."
    >
      <div className="flex flex-col gap-4">
        <div className="relative grid aspect-video w-56 shrink-0 place-items-center overflow-hidden rounded-card border border-line bg-well">
          {preview ? (
            // The API redirects to a signed storage URL — next/image would need
            // every storage host allowlisted, so this stays a plain img.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={preview.url} alt="" className="size-full object-cover" />
          ) : (
            <ImageIcon className="size-6 text-ink-4" aria-hidden />
          )}
          {uploading && (
            <div className="absolute inset-0 grid place-items-center gap-2 bg-surface/80 text-xs text-ink-3">
              <Loader2 className="size-4 animate-spin" />
              {Math.round(progress * 100)}%
            </div>
          )}
        </div>

        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap gap-2">
            <input
              ref={fileInput}
              type="file"
              accept="image/*"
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
              disabled={disabled}
              onClick={() => fileInput.current?.click()}
            >
              <Upload />
              Upload
            </Button>
            <Button
              type="button"
              variant="secondary"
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
                disabled={disabled}
                onClick={() => void save(null)}
              >
                <Trash2 />
                Remove
              </Button>
            )}
          </div>
          <p className="text-sm text-ink-3">
            A wide image works best — it is cropped to 16:9 on the course card.
          </p>
        </div>

        <AssetPickerDialog
          open={pickerOpen}
          kind="image"
          onOpenChange={setPickerOpen}
          onSelect={onSelect}
          contentId={courseId}
        />
      </div>
    </SettingsSection>
  );
}
