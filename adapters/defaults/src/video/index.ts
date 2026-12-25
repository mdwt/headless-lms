import type {
  HostedVideo,
  ObjectStorage,
  VideoHost,
  VideoPlayback,
  VideoStatus,
  VideoUploadInput,
  VideoUploadPlan,
} from "@headless-lms/core/types";

export class StorageVideoHost implements VideoHost {
  readonly id = "storage";

  constructor(private readonly storage: ObjectStorage) {}

  async createUpload(input: VideoUploadInput): Promise<VideoUploadPlan> {
    const { url, headers, expiresInSeconds } = await this.storage.presignUpload({
      key: input.storageKey,
      contentType: input.contentType,
    });
    return {
      key: input.storageKey,
      upload: { protocol: "put", url, headers, expiresInSeconds },
    };
  }

  async uploaded(video: HostedVideo): Promise<VideoStatus> {
    const object = await this.storage.stat(video.key);
    if (!object) {
      return { state: "awaiting-upload" };
    }
    return {
      state: "ready",
      size: object.size,
      ...(object.contentType ? { contentType: object.contentType } : {}),
      durationSeconds: null,
    };
  }

  status(video: HostedVideo): Promise<VideoStatus> {
    return this.uploaded(video);
  }

  async playback(
    key: string,
    input: { expiresInSeconds: number; filename?: string },
  ): Promise<VideoPlayback> {
    const url = await this.storage.presignDownload({
      key,
      expiresInSeconds: input.expiresInSeconds,
      ...(input.filename ? { downloadFilename: input.filename } : {}),
    });
    return { url, delivery: "file" };
  }

  download(key: string, input: { expiresInSeconds: number; filename: string }): Promise<string> {
    return this.storage.presignDownload({
      key,
      expiresInSeconds: input.expiresInSeconds,
      downloadFilename: input.filename,
    });
  }

  remove(key: string): Promise<void> {
    return this.storage.remove(key);
  }
}
