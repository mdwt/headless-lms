import type { VideoUpload } from "@headless-lms/video-upload";

export type {
  UploadError,
  UploadErrorCode,
  UploadOptions,
  UploadTicket,
  VideoUpload,
} from "@headless-lms/video-upload";

export const upload: VideoUpload = async (file, ticket, opts) => {
  if (ticket.protocol !== "put") {
    throw new Error(
      `@headless-lms/video-upload-mediaconvert uploads with "put" and was given a "${ticket.protocol}" ticket: the frontend and the deployment's VIDEO_HOST do not match`,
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
      opts?.onProgress?.(fraction);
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
    const lost = () => settle(new Error("The upload to AWS MediaConvert lost its connection"));

    xhr.open("PUT", ticket.uploadUrl);
    for (const [name, value] of Object.entries(ticket.headers)) {
      xhr.setRequestHeader(name, value);
    }
    xhr.upload.onprogress = (event) => {
      if (event.total > 0) {
        report(event.loaded / event.total);
      }
    };
    xhr.onload = () => {
      if (xhr.status < 200 || xhr.status >= 300) {
        settle(
          new Error(`AWS MediaConvert refused the upload (${xhr.status}): ${xhr.responseText}`),
        );
        return;
      }
      report(1);
      settle();
    };
    xhr.onerror = lost;
    xhr.onabort = lost;
    signal?.addEventListener("abort", onAbort, { once: true });
    xhr.send(file);
  });
};
