// Reads all runtime configuration from the environment and builds the
// ServerConfig that @headless-lms/server consumes. The only file that
// touches process.env.
import type { ServerConfig, ContainerConfig } from "@headless-lms/server";
import type { MinioStorageConfig } from "@headless-lms/adapter-storage-minio";

/** STORAGE_ENDPOINT unset → no storage adapter; asset operations fail loudly. */
export function loadStorageConfig(): MinioStorageConfig | undefined {
  const endPoint = process.env.STORAGE_ENDPOINT;
  if (!endPoint) {
    return undefined;
  }
  return {
    endPoint,
    port: Number(process.env.STORAGE_PORT ?? 9000),
    useSSL: (process.env.STORAGE_USE_SSL ?? "false") === "true",
    accessKey: process.env.STORAGE_ACCESS_KEY ?? "",
    secretKey: process.env.STORAGE_SECRET_KEY ?? "",
    region: process.env.STORAGE_REGION ?? "us-east-1",
    bucket: process.env.STORAGE_BUCKET ?? "headless-lms",
    ...(process.env.STORAGE_PUBLIC_URL ? { publicUrl: process.env.STORAGE_PUBLIC_URL } : {}),
    uploadExpirySeconds: Number(process.env.STORAGE_UPLOAD_EXPIRY ?? 300),
  };
}

export function parseMemberImageMaxBytes(): number {
  const raw = process.env.MEMBER_IMAGE_MAX_BYTES;
  if (raw === undefined || raw === "") {
    return 10 * 1024 * 1024;
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`invalid MEMBER_IMAGE_MAX_BYTES "${raw}" (expected a positive integer)`);
  }
  return value;
}

export function parseMemberFileMaxBytes(): number {
  const raw = process.env.MEMBER_FILE_MAX_BYTES;
  if (raw === undefined || raw === "") {
    return 100 * 1024 * 1024;
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`invalid MEMBER_FILE_MAX_BYTES "${raw}" (expected a positive integer)`);
  }
  return value;
}

function parseDeliveryExpiry(): number {
  const raw = process.env.DELIVERY_URL_EXPIRY;
  if (raw === undefined || raw === "") {
    return 21600;
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1 || value > 604800) {
    throw new Error(`invalid DELIVERY_URL_EXPIRY "${raw}" (expected an integer from 1 to 604800)`);
  }
  return value;
}

function parseFlag(name: string): boolean | undefined {
  const raw = process.env[name]?.trim().toLowerCase();
  if (raw === undefined || raw === "") {
    return undefined;
  }
  if (raw === "true") {
    return true;
  }
  if (raw === "false") {
    return false;
  }
  throw new Error(`invalid ${name} "${process.env[name]}" (expected true or false)`);
}

/** A comma-separated variable as a list; unset or empty → undefined. */
export function parseList(name: string): string[] | undefined {
  const values = (process.env[name] ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  return values.length > 0 ? values : undefined;
}

/** Browser app origins from CLIENT_ORIGIN (comma-separated). */
export function parseClientOrigins(): string[] {
  return (process.env.CLIENT_ORIGIN ?? "http://localhost:8001")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);
}

function loadPlatformConfig(): ContainerConfig["platform"] {
  const key = process.env.PLATFORM_KEY;
  if (!key) {
    return undefined;
  }
  const accountEmail = process.env.PLATFORM_ACCOUNT_EMAIL;
  if (!accountEmail) {
    throw new Error("PLATFORM_KEY is set: set PLATFORM_ACCOUNT_EMAIL too");
  }
  return {
    key,
    accountEmail,
    ...(process.env.PLATFORM_ACCOUNT_NAME && { accountName: process.env.PLATFORM_ACCOUNT_NAME }),
  };
}

function loadContainerConfig(): ContainerConfig {
  const clientOrigins = parseClientOrigins();
  const apiOrigin = process.env.BETTER_AUTH_URL ?? "http://localhost:8000";
  const trustedOrigins = [...new Set([...clientOrigins, apiOrigin])];
  return {
    databaseUrl: process.env.DATABASE_URL ?? "",
    authBaseURL: apiOrigin,
    authSecret: process.env.BETTER_AUTH_SECRET ?? "",
    trustedOrigins,
    credentialStoreKey: process.env.CREDENTIAL_STORE_KEY ?? "",
    cookieDomain: process.env.AUTH_COOKIE_DOMAIN || undefined,
    secureCookies: process.env.NODE_ENV === "production",
    trustedProxies: parseList("AUTH_TRUSTED_PROXIES"),
    ipAddressHeaders: parseList("AUTH_IP_ADDRESS_HEADERS"),
    adminAppUrl: process.env.ADMIN_APP_URL ?? "http://localhost:8001",
    deliveryExpirySeconds: parseDeliveryExpiry(),
    memberImageMaxBytes: parseMemberImageMaxBytes(),
    memberFileMaxBytes: parseMemberFileMaxBytes(),
    platform: loadPlatformConfig(),
    disableSignUp: parseFlag("DISABLE_SIGN_UP"),
  };
}

export function loadServerConfig(): ServerConfig {
  const container = loadContainerConfig();
  return {
    port: Number(process.env.PORT ?? 8000),
    host: process.env.HOST ?? "0.0.0.0",
    // BETTER_AUTH_URL is the API's own origin; reuse it so the public URL
    // can never drift from what better-auth is configured with.
    publicUrl: container.authBaseURL,
    clientOrigins: parseClientOrigins(),
    deliveryExpirySeconds: container.deliveryExpirySeconds,
    memberImageMaxBytes: container.memberImageMaxBytes,
    memberFileMaxBytes: container.memberFileMaxBytes,
    // LISTEN needs a session connection; behind a transaction-mode pooler
    // point PUBSUB_DATABASE_URL at Postgres directly.
    pubsubDatabaseUrl: process.env.PUBSUB_DATABASE_URL || container.databaseUrl,
    container,
  };
}
