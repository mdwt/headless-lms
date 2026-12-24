import type { ObjectStorage } from "@headless-lms/server";
import { MinioStorageAdapter } from "@headless-lms/adapter-storage-minio";
import { S3StorageAdapter } from "@headless-lms/adapter-storage-s3";
import type { StorageConfig } from "./config.js";

export function buildStorage(config: StorageConfig): ObjectStorage {
  return config.adapter === "s3"
    ? new S3StorageAdapter(config.s3)
    : new MinioStorageAdapter(config.minio);
}
