export type DbAnswer = { mode: "docker" } | { mode: "url"; url: string };
export type StorageAnswer =
  | { mode: "rustfs" }
  | {
      mode: "s3";
      endPoint: string;
      port: number;
      useSSL: boolean;
      accessKey: string;
      secretKey: string;
      region: string;
      bucket: string;
    }
  | { mode: "skip" };

export interface Answers {
  name: string;
  db: DbAnswer;
  storage: StorageAnswer;
  port: number;
  clientOrigins: string;
}

export function defaultAnswers(name: string): Answers {
  return {
    name,
    db: { mode: "docker" },
    storage: { mode: "rustfs" },
    port: 8000,
    clientOrigins: "http://localhost:8001",
  };
}

/** my-lms → my_lms: the docker Postgres database name. */
export function dbName(name: string): string {
  return name.replace(/[^a-zA-Z0-9]+/g, "_").toLowerCase();
}

export function bucketName(name: string): string {
  const bucket = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 63)
    .replace(/^-|-$/g, "");
  return bucket.length < 3 ? `${bucket}-lms` : bucket;
}
