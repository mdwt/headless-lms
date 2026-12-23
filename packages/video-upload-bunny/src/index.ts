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

const refused = (status: number, text: string) =>
  Object.assign(new Error(`Bunny Stream refused the upload (${status}): ${text}`), {
    code: "upload_refused" as const,
    status,
  }) satisfies UploadError;

const interrupted = (cause: unknown) =>
  Object.assign(new Error(cause instanceof Error ? cause.message : String(cause), { cause }), {
    code: "upload_interrupted" as const,
  }) satisfies UploadError;

const isOffline = () => globalThis.navigator?.onLine === false;

const retryable = (status: number) =>
  status < 400 || status >= 500 || status === 409 || status === 423;

export const upload: VideoUpload = async (file, ticket, opts) => {
  if (ticket.protocol !== "tus") {
    throw unsupported(
      `@headless-lms/video-upload-bunny uploads with "tus" and was given a "${ticket.protocol}" ticket: the frontend and the deployment's VIDEO_HOST do not match`,
    );
  }
  if (!ticket.create) {
    throw unsupported(
      `@headless-lms/video-upload-bunny has the browser create a "tus" upload and was given a "tus" ticket for an upload the server created: the frontend and the deployment's VIDEO_HOST do not match`,
    );
  }
  const signal = opts?.signal;
  signal?.throwIfAborted();
  const { Upload } = await import("tus-js-client").catch((error: unknown) => {
    throw interrupted(error);
  });
  signal?.throwIfAborted();

  await new Promise<void>((resolve, reject) => {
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
    const resume = () => tus.start();
    const stop = () => {
      globalThis.removeEventListener?.("online", resume);
      void tus.abort();
      reject(signal?.reason);
    };
    const tus = new Upload(file, {
      endpoint: ticket.uploadUrl,
      headers: ticket.headers,
      metadata: ticket.metadata,
      ...(ticket.chunkSize !== null && { chunkSize: ticket.chunkSize }),
      retryDelays: [0, 1000, 3000, 5000, 10000],
      storeFingerprintForResuming: false,
      onBeforeRequest: () => signal?.throwIfAborted(),
      onProgress: (sent, total) => {
        if (sent < total) {
          report(sent / total);
        }
      },
      onSuccess: () => {
        signal?.removeEventListener("abort", stop);
        resolve();
        report(1);
      },
      onError: (error) => {
        if (signal?.aborted) {
          return;
        }
        const response = "originalResponse" in error ? error.originalResponse : null;
        const status = response?.getStatus() ?? 0;
        if (isOffline() && retryable(status)) {
          globalThis.addEventListener("online", resume, { once: true });
          return;
        }
        signal?.removeEventListener("abort", stop);
        reject(
          response && status >= 400 ? refused(status, response.getBody()) : interrupted(error),
        );
      },
    });
    signal?.addEventListener("abort", stop, { once: true });
    tus.start();
  });
};
