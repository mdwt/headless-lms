import type { VideoUpload } from "@headless-lms/video-upload";

export const upload: VideoUpload = async (file, ticket, opts) => {
  if (ticket.protocol !== "tus") {
    throw new Error(
      `@headless-lms/video-upload-cloudflare uploads with "tus" and was given a "${ticket.protocol}" ticket: the frontend and the deployment's VIDEO_HOST do not match`,
    );
  }
  if (ticket.create) {
    throw new Error(
      `@headless-lms/video-upload-cloudflare uploads to a "tus" upload the server created and was given a "tus" ticket that has the browser create the upload: the frontend and the deployment's VIDEO_HOST do not match`,
    );
  }
  const signal = opts?.signal;
  signal?.throwIfAborted();
  const { Upload } = await import("tus-js-client");
  signal?.throwIfAborted();

  await new Promise<void>((resolve, reject) => {
    let reported = 0;
    const report = (fraction: number) => {
      reported = Math.max(reported, fraction);
      try {
        opts?.onProgress?.(reported);
      } catch (error) {
        globalThis.reportError?.(error);
      }
    };
    const stop = () => {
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
        if (total > 0) {
          report(sent / total);
        }
      },
      onSuccess: () => {
        signal?.removeEventListener("abort", stop);
        resolve();
        report(1);
      },
      onError: (error) => {
        signal?.removeEventListener("abort", stop);
        const response = "originalResponse" in error ? error.originalResponse : null;
        reject(
          response
            ? new Error(
                `Cloudflare Stream refused the upload (${response.getStatus()}): ${response.getBody()}`,
              )
            : error,
        );
      },
    });
    signal?.addEventListener("abort", stop, { once: true });
    tus.start();
  });
};

export type {
  UploadError,
  UploadErrorCode,
  UploadOptions,
  UploadTicket,
  VideoUpload,
} from "@headless-lms/video-upload";
