import type { UploadNotReadyCode, UploadNotReadyError } from "@headless-lms/editor";

export const NOT_READY_HINT: Record<UploadNotReadyCode, string> = {
  upload_processing: "Add it from the library when it is ready.",
  upload_unconfirmed: "Check it again in the library, then add it from there.",
};

export function uploadNotReady(cause: unknown): UploadNotReadyCode | null {
  const code = (cause as Partial<UploadNotReadyError> | null)?.code;
  return code && Object.hasOwn(NOT_READY_HINT, code) ? code : null;
}
