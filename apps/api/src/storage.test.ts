import { MinioStorageAdapter } from "@headless-lms/adapter-storage-minio";
import { S3StorageAdapter } from "@headless-lms/adapter-storage-s3";
import { describe, expect, it } from "vitest";
import { buildStorage } from "./storage.js";

describe("buildStorage", () => {
  it("builds the MinIO adapter", () => {
    const storage = buildStorage({
      adapter: "minio",
      bucket: "lms",
      minio: {
        endPoint: "localhost",
        port: 8006,
        useSSL: false,
        accessKey: "minioadmin",
        secretKey: "minioadmin",
        region: "us-east-1",
        bucket: "lms",
        uploadExpirySeconds: 900,
      },
    });
    expect(storage).toBeInstanceOf(MinioStorageAdapter);
    expect(storage.uploadExpirySeconds).toBe(900);
  });

  it("builds the S3 adapter", () => {
    const storage = buildStorage({
      adapter: "s3",
      bucket: "lms",
      s3: {
        region: "eu-west-1",
        bucket: "lms",
        publicBaseUrl: "https://lms.s3.amazonaws.com",
        uploadExpirySeconds: 900,
      },
    });
    expect(storage).toBeInstanceOf(S3StorageAdapter);
    expect(storage.uploadExpirySeconds).toBe(900);
  });
});
