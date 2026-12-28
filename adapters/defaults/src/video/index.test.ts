import { describe, expect, it, vi } from "vitest";
import {
  CONTRACT_UPLOAD,
  videoHostContract,
  type VideoHostContractHarness,
} from "@headless-lms/core/shared/video-host-contract";
import type { ObjectStorage, VideoHost } from "@headless-lms/core/types";
import { StorageVideoHost } from "./index.js";

const KEY = CONTRACT_UPLOAD.storageKey;
const LINK = { expiresInSeconds: 21600, filename: "lesson-1.mp4" };
const VIDEO = { orgId: "org_1", assetId: "asset_1", key: KEY };

function memoryStorage() {
  const objects = new Map<string, { size: number; contentType?: string }>();
  let calls = 0;
  const storage = {
    uploadExpirySeconds: 300,
    presignUpload: vi.fn(async ({ key, contentType }: { key: string; contentType?: string }) => ({
      url: `https://storage.test/${key}?signature=put`,
      method: "PUT" as const,
      key,
      expiresInSeconds: 300,
      headers: contentType ? { "Content-Type": contentType } : ({} as Record<string, string>),
    })),
    presignDownload: vi.fn(
      async ({ key }: { key: string }) => `https://storage.test/${key}?signature=get`,
    ),
    stat: vi.fn(async (key: string) => {
      calls += 1;
      const object = objects.get(key);
      return object ? { key, ...object } : null;
    }),
    readStart: async () => new Uint8Array(),
    list: async () => [],
    copy: async () => undefined,
    publish: async () => undefined,
    publicUrl: (key: string) => `https://storage.test/${key}`,
    remove: vi.fn(async (key: string) => {
      calls += 1;
      objects.delete(key);
    }),
  } satisfies ObjectStorage;
  return { storage, objects, calls: () => calls };
}

function upload(objects: ReturnType<typeof memoryStorage>["objects"], key: string) {
  objects.set(key, { size: CONTRACT_UPLOAD.size, contentType: CONTRACT_UPLOAD.contentType });
}

function harness(): VideoHostContractHarness {
  const { storage, objects, calls } = memoryStorage();
  return {
    host: new StorageVideoHost(storage),
    provider: {
      receiveUpload: (key) => upload(objects, key),
      finishProcessing: () => undefined,
      failProcessing: () => undefined,
      holds: (key) => objects.has(key),
      calls,
    },
    expects: { delivery: "file", processes: false, downloadable: true, replacesKey: false },
  };
}

function setup() {
  const memory = memoryStorage();
  return { ...memory, host: new StorageVideoHost(memory.storage) };
}

describe("StorageVideoHost contract", () => {
  for (const { name, run } of videoHostContract(harness)) {
    it(name, run);
  }
});

describe("StorageVideoHost", () => {
  it("is the storage host", () => {
    expect(setup().host.id).toBe("storage");
  });

  it("createUpload presigns a PUT to the storage key", async () => {
    const { host, storage } = setup();

    const { key, upload } = await host.createUpload(CONTRACT_UPLOAD);

    expect(key).toBe("org/org_1/video/asset_1/lesson-1.mp4");
    expect(upload).toEqual({
      protocol: "put",
      url: `https://storage.test/${KEY}?signature=put`,
      headers: { "Content-Type": "video/mp4" },
      expiresInSeconds: 300,
    });
    expect(storage.presignUpload).toHaveBeenCalledWith({ key: KEY, contentType: "video/mp4" });
  });

  it("uploaded answers ready with the stored size and type", async () => {
    const { host, objects } = setup();
    upload(objects, KEY);
    const ready = {
      state: "ready",
      size: 1503238553,
      contentType: "video/mp4",
      durationSeconds: null,
    };

    expect(await host.uploaded(VIDEO)).toEqual(ready);
    expect(await host.status(VIDEO)).toEqual(ready);
  });

  it("uploaded leaves out a content type storage does not report", async () => {
    const { host, objects } = setup();
    objects.set(KEY, { size: 42 });

    const answer = await host.uploaded(VIDEO);

    expect(answer).toEqual({ state: "ready", size: 42, durationSeconds: null });
    expect(answer).not.toHaveProperty("contentType");
  });

  it("playback is the file, saved under the filename when given", async () => {
    const { host, storage } = setup();

    const playback = await host.playback(KEY, LINK);

    expect(playback).toEqual({
      url: `https://storage.test/${KEY}?signature=get`,
      delivery: "file",
    });
    expect(storage.presignDownload).toHaveBeenLastCalledWith({
      key: KEY,
      expiresInSeconds: 21600,
      downloadFilename: "lesson-1.mp4",
    });

    await host.playback(KEY, { expiresInSeconds: 21600 });

    expect(storage.presignDownload.mock.lastCall?.[0]).not.toHaveProperty("downloadFilename");
  });

  it("download presigns under the filename", async () => {
    const { host, storage } = setup();

    expect(await host.download(KEY, LINK)).toBe(`https://storage.test/${KEY}?signature=get`);
    expect(storage.presignDownload).toHaveBeenCalledWith({
      key: KEY,
      expiresInSeconds: 21600,
      downloadFilename: "lesson-1.mp4",
    });
  });

  it("remove deletes the object from storage", async () => {
    const { host, storage, objects } = setup();
    upload(objects, KEY);

    await host.remove(KEY);

    expect(objects.has(KEY)).toBe(false);
    expect(storage.remove).toHaveBeenCalledWith(KEY);
  });

  it("has no notification, check or usage", () => {
    const host: VideoHost = setup().host;

    expect(host.notification).toBeUndefined();
    expect(host.check).toBeUndefined();
    expect(host.usage).toBeUndefined();
  });
});
