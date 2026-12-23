import type { VideoUpload } from "@headless-lms/video-upload";

export const upload: VideoUpload = async (file, ticket, opts) => {
  if (ticket.protocol !== "tus" || !ticket.create) {
    throw new Error(
      `@headless-lms/video-upload-bunny uploads with "tus" and was given a "${ticket.protocol}" ticket: the frontend and the deployment's VIDEO_HOST do not match`,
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
      opts?.onProgress?.(reported);
    };
    const stop = () => {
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
      onProgress: (sent, total) => {
        if (total > 0) {
          report(sent / total);
        }
      },
      onSuccess: () => {
        signal?.removeEventListener("abort", stop);
        report(1);
        resolve();
      },
      onError: (error) => {
        signal?.removeEventListener("abort", stop);
        const response = "originalResponse" in error ? error.originalResponse : null;
        reject(
          response
            ? new Error(
                `Bunny Stream refused the upload (${response.getStatus()}): ${response.getBody()}`,
              )
            : error,
        );
      },
    });
    signal?.addEventListener("abort", stop, { once: true });
    tus.start();
  });
};

export type { UploadOptions, UploadTicket, VideoUpload } from "@headless-lms/video-upload";
