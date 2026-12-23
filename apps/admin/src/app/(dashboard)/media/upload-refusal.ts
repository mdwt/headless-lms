import { toast } from "sonner";

import type { Refusal } from "../../../lib/api/refusal";

import { isNotReady } from "./upload-flow";

export function showUploadRefusal(refusal: Refusal): void {
  if (!isNotReady(refusal)) {
    toast.error("Upload failed", { description: refusal.refused });
    return;
  }
  toast.info("File not confirmed yet", {
    description:
      "It is in the media library. Open it there, choose Check again, then pick it here.",
    duration: Infinity,
    closeButton: true,
  });
}
