import type { VideoUpload } from "@headless-lms/video-upload";

export type {
  UploadError,
  UploadErrorCode,
  UploadOptions,
  UploadTicket,
  VideoUpload,
} from "@headless-lms/video-upload";

const RETRY_DELAYS = [0, 1000, 3000, 5000];

const refusal = (status: number, text: string) =>
  new Error(`Mux refused the upload (${status}): ${text}`);

const retryable = (status: number) => status === 408 || status === 429 || status >= 500;

const wait = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    signal?.throwIfAborted();
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });

const storedBytes = (range: string | null) => {
  const last = /-(\d+)$/.exec(range ?? "")?.[1];
  return last === undefined ? undefined : Number(last) + 1;
};

interface Answer {
  status: number;
  text: string;
  range: string | null;
}

const put = (
  url: string,
  contentRange: string,
  body: Blob | null,
  signal: AbortSignal | undefined,
  onSent: (bytes: number) => void,
) =>
  new Promise<Answer>((resolve, reject) => {
    signal?.throwIfAborted();
    const xhr = new XMLHttpRequest();
    const onAbort = () => {
      reject(signal?.reason);
      xhr.abort();
    };
    const lost = () => {
      signal?.removeEventListener("abort", onAbort);
      reject(new Error("The upload to Mux lost its connection"));
    };
    xhr.open("PUT", url);
    xhr.setRequestHeader("Content-Range", contentRange);
    xhr.upload.onprogress = (event) => onSent(event.loaded);
    xhr.onload = () => {
      signal?.removeEventListener("abort", onAbort);
      resolve({
        status: xhr.status,
        text: xhr.responseText,
        range: xhr.getResponseHeader("Range"),
      });
    };
    xhr.onerror = lost;
    xhr.onabort = lost;
    signal?.addEventListener("abort", onAbort, { once: true });
    xhr.send(body);
  });

export const upload: VideoUpload = async (file, ticket, opts) => {
  if (ticket.protocol !== "chunked-put") {
    throw new Error(
      `@headless-lms/video-upload-mux uploads with "chunked-put" and was given a "${ticket.protocol}" ticket: the frontend and the deployment's VIDEO_HOST do not match`,
    );
  }
  const { uploadUrl, chunkSize } = ticket;
  const signal = opts?.signal;
  const total = file.size;
  let offset = 0;
  let furthest = 0;
  let failures = 0;
  let lost = false;
  let reported = 0;
  const report = (fraction: number) => {
    if (fraction > reported) {
      reported = fraction;
      opts?.onProgress?.(fraction);
    }
  };
  const reportStored = (bytes: number) => {
    if (bytes < total) {
      report(bytes / total);
    }
  };

  for (;;) {
    signal?.throwIfAborted();
    const asking = lost;
    const start = offset;
    const end = Math.min(start + chunkSize, total);
    let answer: Answer | undefined;
    let failure: unknown;
    try {
      answer = await put(
        uploadUrl,
        asking ? `bytes */${total}` : `bytes ${start}-${end - 1}/${total}`,
        asking ? null : file.slice(start, end),
        signal,
        (sent) => reportStored(start + sent),
      );
    } catch (error) {
      signal?.throwIfAborted();
      failure = error;
    }
    if (answer) {
      const { status, text, range } = answer;
      if (status === 200 || status === 201) {
        break;
      }
      if (status === 308) {
        offset = storedBytes(range) ?? (asking ? 0 : end);
        const moved = asking || offset > start;
        lost = false;
        if (offset > furthest) {
          furthest = offset;
          failures = 0;
          reportStored(offset);
        }
        if (moved && offset < total) {
          continue;
        }
      }
      failure = refusal(status, text);
      if (status !== 308 && !retryable(status)) {
        throw failure;
      }
    }
    const delay = RETRY_DELAYS[failures];
    if (delay === undefined) {
      throw failure;
    }
    failures += 1;
    lost = true;
    await wait(delay, signal);
  }
  report(1);
};
