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
  Object.assign(new Error(`Cloudflare Stream refused the upload (${status})`, { cause }), {
    code: "upload_refused" as const,
    status,
  }) satisfies UploadError;

const interrupted = (message: string, cause: unknown) =>
  Object.assign(new Error(message, { cause }), {
    code: "upload_interrupted" as const,
  }) satisfies UploadError;

const rejection = (status: number, cause: unknown) => {
  if (status >= 400) {
    return refused(status, cause);
  }
  return interrupted(
    status > 0
      ? `Cloudflare Stream gave an answer the upload cannot use (${status})`
      : "The upload to Cloudflare Stream was interrupted",
    cause,
  );
};

const isOffline = () => globalThis.navigator?.onLine === false;

const retryable = (status: number) =>
  status < 400 || status >= 500 || status === 409 || status === 423;

export const upload: VideoUpload = async (file, ticket, opts) => {
  if (ticket.protocol !== "tus") {
    throw unsupported(
      `@headless-lms/adapter-video-cloudflare/client uploads with "tus" and was given a "${ticket.protocol}" ticket: the frontend and the deployment's VIDEO_HOST do not match`,
    );
  }
  if (ticket.create) {
    throw unsupported(
      `@headless-lms/adapter-video-cloudflare/client uploads to a "tus" upload the server created and was given a "tus" ticket that has the browser create the upload: the frontend and the deployment's VIDEO_HOST do not match`,
    );
  }
  const signal = opts?.signal;
  signal?.throwIfAborted();
  const { Upload } = await import("tus-js-client").catch((error: unknown) => {
    signal?.throwIfAborted();
    throw rejection(0, error);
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
      uploadUrl: ticket.uploadUrl,
      headers: ticket.headers,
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
        reject(rejection(status, error));
      },
    });
    signal?.addEventListener("abort", stop, { once: true });
    tus.start();
  });
};
