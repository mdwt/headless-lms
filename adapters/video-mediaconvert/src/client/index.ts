import type { UploadError, VideoUpload } from "@headless-lms/video-upload";

export type {
  UploadError,
  UploadErrorCode,
  UploadOptions,
  UploadTicket,
  VideoUpload,
} from "@headless-lms/video-upload";

const unsupported = (message: string) =>
  Object.assign(new Error(message), {
    code: "upload_unsupported" as const,
  }) satisfies UploadError;

const refused = (status: number, cause: unknown) =>
  Object.assign(new Error(`AWS MediaConvert refused the upload (${status})`, { cause }), {
    code: "upload_refused" as const,
    status,
  }) satisfies UploadError;

const interrupted = (message: string, cause?: unknown) =>
  Object.assign(new Error(message, { cause }), {
    code: "upload_interrupted" as const,
  }) satisfies UploadError;

export const upload: VideoUpload = async (file, ticket, opts) => {
  if (ticket.protocol !== "put") {
    throw unsupported(
      `@headless-lms/adapter-video-mediaconvert/client uploads with "put" and was given a "${ticket.protocol}" ticket: the frontend and the deployment's VIDEO_HOST do not match`,
    );
  }
  const signal = opts?.signal;
  signal?.throwIfAborted();

  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let reported = 0;
    const report = (fraction: number) => {
      if (fraction <= reported) {
        return;
      }
      reported = fraction;
      try {
        opts?.onProgress?.(fraction);
      } catch (error) {
        globalThis.reportError?.(error);
      }
    };
    const onAbort = () => {
      reject(signal?.reason);
      xhr.abort();
    };
    const settle = (error?: Error) => {
      signal?.removeEventListener("abort", onAbort);
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    };
    const lost = (event: ProgressEvent) =>
      settle(interrupted("The upload to AWS MediaConvert lost its connection", event));

    xhr.upload.onprogress = (event) => {
      if (event.loaded < event.total) {
        report(event.loaded / event.total);
      }
    };
    xhr.onload = () => {
      const { status, responseText } = xhr;
      if (status >= 400) {
        settle(refused(status, responseText));
        return;
      }
      if (status < 200 || status >= 300) {
        settle(
          interrupted(
            `AWS MediaConvert gave an answer the upload cannot use (${status})`,
            responseText,
          ),
        );
        return;
      }
      settle();
      report(1);
    };
    xhr.onerror = lost;
    xhr.onabort = lost;
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      xhr.open("PUT", ticket.uploadUrl);
      for (const [name, value] of Object.entries(ticket.headers)) {
        xhr.setRequestHeader(name, value);
      }
      xhr.send(file);
    } catch (error) {
      settle(interrupted("The upload to AWS MediaConvert could not be sent", error));
    }
  });
};
