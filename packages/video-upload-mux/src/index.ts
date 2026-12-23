import type { VideoUpload } from "@headless-lms/video-upload";

export type { UploadOptions, UploadTicket, VideoUpload } from "@headless-lms/video-upload";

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
  return last === undefined ? 0 : Number(last) + 1;
};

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

  for (;;) {
    signal?.throwIfAborted();
    const asking = lost;
    const end = Math.min(offset + chunkSize, total);
    let response: Response | undefined;
    let failure: unknown;
    try {
      response = await fetch(uploadUrl, {
        method: "PUT",
        headers: {
          "Content-Range": asking ? `bytes */${total}` : `bytes ${offset}-${end - 1}/${total}`,
        },
        body: asking ? undefined : file.slice(offset, end),
        signal,
      });
    } catch (error) {
      signal?.throwIfAborted();
      failure = error;
    }
    if (response) {
      const { status } = response;
      if (status === 200 || status === 201) {
        break;
      }
      if (status === 308) {
        offset = asking ? storedBytes(response.headers.get("Range")) : end;
        lost = false;
        if (offset > furthest) {
          furthest = offset;
          failures = 0;
          if (offset < total) {
            opts?.onProgress?.(offset / total);
          }
        }
        if (offset < total) {
          continue;
        }
      }
      failure = refusal(status, await response.text().catch(() => ""));
      signal?.throwIfAborted();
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
  opts?.onProgress?.(1);
};
