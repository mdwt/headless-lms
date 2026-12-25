import type { UploadItem } from "./library-session";

export function isPaused(
  { status, resumes }: Pick<UploadItem, "status" | "resumes">,
  isOnline: boolean,
): boolean {
  return status === "uploading" && resumes && !isOnline;
}

export function uploadText(
  upload: Pick<UploadItem, "status" | "resumes" | "percent" | "reason">,
  isOnline: boolean,
): string {
  switch (upload.status) {
    case "uploading":
      return isPaused(upload, isOnline)
        ? "You are offline. The upload goes on when the connection is back."
        : "Uploading";
    case "confirming":
      return "Confirming the upload";
    case "processing":
      return upload.percent === null ? "Processing" : `Processing ${upload.percent}%`;
    case "done":
      return "Uploaded";
    case "later":
    case "error":
      return upload.reason ?? "";
  }
}
