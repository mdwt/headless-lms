import { toast } from "sonner";

import type { Refusal } from "@/lib/api/refusal";

import { isNotReady } from "./upload-flow";

const NOT_CONFIRMED_SHOWN_FOR = 15_000;

export function showUploadRefusal(refusal: Refusal, field: string): void {
  const id = `upload-${field}`;
  if (!isNotReady(refusal)) {
    toast.error("Upload failed", {
      id,
      description: refusal.refused,
      duration: undefined,
      closeButton: undefined,
    });
    return;
  }
  toast.info("File not confirmed yet", {
    id,
    description:
      "It is in the media library. Open it there, choose Check again, then pick it here.",
    duration: NOT_CONFIRMED_SHOWN_FOR,
    closeButton: true,
  });
}
