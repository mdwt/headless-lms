// Reads all runtime configuration from the environment and builds the
// ServerConfig that @headless-lms/server consumes. The only file that
// touches process.env.
import { createPrivateKey } from "node:crypto";
import type { ServerConfig, ContainerConfig, PushConfig } from "@headless-lms/server";
import type { ResendEmailConfig } from "@headless-lms/adapter-email-resend";
import type { MinioStorageConfig } from "@headless-lms/adapter-storage-minio";
import type { S3StorageConfig } from "@headless-lms/adapter-storage-s3";
import type { BunnyStreamConfig } from "@headless-lms/adapter-video-bunny/server";
import type { CloudflareStreamConfig } from "@headless-lms/adapter-video-cloudflare/server";
import type { MediaConvertConfig } from "@headless-lms/adapter-video-mediaconvert/server";
import type { MuxConfig } from "@headless-lms/adapter-video-mux/server";
import type { CloudflareWorkflowsConfig } from "@headless-lms/adapter-workflow-cloudflare/server";

export function loadHatchetClientToken(env: NodeJS.ProcessEnv = process.env): string {
  const token = env.HATCHET_CLIENT_TOKEN?.trim();
  if (!token) {
    throw new Error(
      "HATCHET_CLIENT_TOKEN is not set: the API runs automations and scheduled jobs on Hatchet and will not start without a tenant token",
    );
  }
  return token;
}

export type WorkflowConfig =
  { adapter: "hatchet" } | { adapter: "cloudflare"; cloudflare: CloudflareWorkflowsConfig };

const LOOPBACK_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

function isWorkerUrl(value: string): boolean {
  if (!URL.canParse(value)) {
    return false;
  }
  const { protocol, hostname } = new URL(value);
  return protocol === "https:" || (protocol === "http:" && LOOPBACK_HOSTS.includes(hostname));
}

function loadCloudflareWorkflowsConfig(): CloudflareWorkflowsConfig {
  const names = ["CLOUDFLARE_WORKFLOWS_URL", "CLOUDFLARE_WORKFLOWS_SECRET"];
  const env = providerEnv("Cloudflare Workflows", names, trimmedEnv);
  if (!env) {
    throw new Error(`WORKFLOW_ADAPTER is cloudflare: set ${names.join(", ")}`);
  }
  const workerUrl = env.CLOUDFLARE_WORKFLOWS_URL!;
  const secret = env.CLOUDFLARE_WORKFLOWS_SECRET!;
  if (!isWorkerUrl(workerUrl)) {
    throw new Error(
      "invalid CLOUDFLARE_WORKFLOWS_URL (expected the Worker's https address, or http on a loopback host)",
    );
  }
  requireHeaderSecret("CLOUDFLARE_WORKFLOWS_SECRET", secret);
  if (secret.length < 32) {
    throw new Error("invalid CLOUDFLARE_WORKFLOWS_SECRET (expected at least 32 characters)");
  }
  return { workerUrl, secret };
}

export function loadWorkflowConfig(): WorkflowConfig {
  const adapter = trimmedEnv("WORKFLOW_ADAPTER") || "hatchet";
  if (adapter === "hatchet") {
    loadHatchetClientToken();
    return { adapter };
  }
  if (adapter === "cloudflare") {
    return { adapter, cloudflare: loadCloudflareWorkflowsConfig() };
  }
  throw new Error(`invalid WORKFLOW_ADAPTER "${adapter}" (expected one of hatchet, cloudflare)`);
}

/** EMAIL_SINK_DIR wins over RESEND_API_KEY: development writes every email there. */
export function loadEmailSinkDir(): string | undefined {
  return process.env.EMAIL_SINK_DIR || undefined;
}

/** RESEND_API_KEY unset → no transport; email sends fail loudly. */
export function loadEmailConfig(): ResendEmailConfig | undefined {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    return undefined;
  }
  return { apiKey, from: process.env.EMAIL_FROM ?? "onboarding@resend.dev" };
}

function providerEnv(
  provider: string,
  names: string[],
  read = (name: string) => process.env[name] ?? "",
): Record<string, string> | undefined {
  const values = Object.fromEntries(names.map((name) => [name, read(name)]));
  const set = names.filter((name) => values[name] !== "");
  if (set.length === 0) {
    return undefined;
  }
  const missing = names.filter((name) => values[name] === "");
  if (missing.length > 0) {
    throw new Error(`incomplete ${provider} configuration: set ${missing.join(", ")}`);
  }
  return values;
}

/** Push credentials per provider; a provider with none of its variables set is not configured. */
export function loadPushConfig(): PushConfig {
  const push: PushConfig = {};
  const apns = providerEnv("APNs", ["APNS_TEAM_ID", "APNS_KEY_ID", "APNS_KEY", "APNS_BUNDLE_IDS"]);
  if (apns) {
    push.apns = {
      teamId: apns.APNS_TEAM_ID!,
      keyId: apns.APNS_KEY_ID!,
      key: apns.APNS_KEY!.replace(/\\n/g, "\n"),
      bundleIds: apns
        .APNS_BUNDLE_IDS!.split(",")
        .map((id) => id.trim())
        .filter(Boolean),
    };
  }
  const fcm = providerEnv("FCM", ["FCM_SERVICE_ACCOUNT"]);
  if (fcm) {
    let serviceAccount: unknown;
    try {
      serviceAccount = JSON.parse(fcm.FCM_SERVICE_ACCOUNT!);
    } catch {
      throw new Error("invalid FCM_SERVICE_ACCOUNT (expected the service account JSON)");
    }
    if (
      typeof serviceAccount !== "object" ||
      serviceAccount === null ||
      Array.isArray(serviceAccount)
    ) {
      throw new Error("invalid FCM_SERVICE_ACCOUNT (expected the service account JSON)");
    }
    push.fcm = { serviceAccount: serviceAccount as Record<string, unknown> };
  }
  const webpush = providerEnv("Web Push", [
    "VAPID_PUBLIC_KEY",
    "VAPID_PRIVATE_KEY",
    "VAPID_SUBJECT",
  ]);
  if (webpush) {
    push.webpush = {
      publicKey: webpush.VAPID_PUBLIC_KEY!,
      privateKey: webpush.VAPID_PRIVATE_KEY!,
      subject: webpush.VAPID_SUBJECT!,
    };
  }
  return push;
}

function trimmedEnv(name: string): string {
  return process.env[name]?.trim() ?? "";
}

function optionalText<K extends string>(names: Record<K, string>): Partial<Record<K, string>> {
  const options: Partial<Record<K, string>> = {};
  for (const option in names) {
    const value = trimmedEnv(names[option]);
    if (value) {
      options[option] = value;
    }
  }
  return options;
}

function optionalCounts<K extends string>(
  names: Record<K, string>,
  min = 1,
  max?: number,
): Partial<Record<K, number>> {
  const options: Partial<Record<K, number>> = {};
  for (const option in names) {
    const value = trimmedEnv(names[option]) ? parseCount(names[option], min, max) : undefined;
    if (value !== undefined) {
      options[option] = value;
    }
  }
  return options;
}

export type StorageConfig =
  | { adapter: "minio"; bucket: string; minio: MinioStorageConfig }
  | { adapter: "s3"; bucket: string; s3: S3StorageConfig };

export function loadStorageConfig(): StorageConfig {
  const adapter = trimmedEnv("STORAGE_ADAPTER") || "minio";
  if (adapter === "minio") {
    const minio = loadMinioConfig();
    return { adapter, bucket: minio.bucket, minio };
  }
  if (adapter === "s3") {
    const s3 = loadS3Config();
    return { adapter, bucket: s3.bucket, s3 };
  }
  throw new Error(`invalid STORAGE_ADAPTER "${adapter}" (expected one of minio, s3)`);
}

function loadMinioConfig(): MinioStorageConfig {
  return {
    endPoint: process.env.STORAGE_ENDPOINT ?? "localhost",
    port: Number(process.env.STORAGE_PORT ?? 8006),
    useSSL: (process.env.STORAGE_USE_SSL ?? "false") === "true",
    accessKey: process.env.STORAGE_ACCESS_KEY ?? "minioadmin",
    secretKey: process.env.STORAGE_SECRET_KEY ?? "minioadmin",
    region: process.env.STORAGE_REGION ?? "us-east-1",
    bucket: process.env.STORAGE_BUCKET ?? "headless-lms",
    ...(process.env.STORAGE_PUBLIC_URL ? { publicUrl: process.env.STORAGE_PUBLIC_URL } : {}),
    uploadExpirySeconds: Number(process.env.STORAGE_UPLOAD_EXPIRY ?? 300),
  };
}

function requireFullUrl(name: string): void {
  const value = trimmedEnv(name);
  if (value && !(/^https?:\/\//i.test(value) && URL.canParse(value))) {
    throw new Error(
      `invalid ${name} (the S3 adapter takes a full URL, such as https://files.example.com)`,
    );
  }
}

function isCloudFrontKey(pem: string): boolean {
  try {
    const { asymmetricKeyType, asymmetricKeyDetails } = createPrivateKey(pem);
    return (
      (asymmetricKeyType === "rsa" && asymmetricKeyDetails?.modulusLength === 2048) ||
      (asymmetricKeyType === "ec" && asymmetricKeyDetails?.namedCurve === "prime256v1")
    );
  } catch {
    return false;
  }
}

function readCloudFrontKey(value: string): string {
  const pem = value.replace(/(?:\\r)?\\n/g, "\n");
  if (!isCloudFrontKey(pem)) {
    throw new Error(
      "invalid STORAGE_CLOUDFRONT_PRIVATE_KEY (expected an RSA 2048 or ECDSA P-256 private key as a PEM, not base64-encoded, with its line breaks or \\n in their place)",
    );
  }
  return pem;
}

function loadS3Config(): S3StorageConfig {
  const missing = ["STORAGE_REGION", "STORAGE_BUCKET"].filter((name) => !trimmedEnv(name));
  if (missing.length > 0) {
    throw new Error(`incomplete S3 storage configuration: set ${missing.join(", ")}`);
  }
  if (!trimmedEnv("STORAGE_ACCESS_KEY") !== !trimmedEnv("STORAGE_SECRET_KEY")) {
    throw new Error(
      "incomplete S3 storage credentials: set both STORAGE_ACCESS_KEY and STORAGE_SECRET_KEY, or neither to use the default AWS credential chain",
    );
  }
  for (const name of ["STORAGE_ENDPOINT", "STORAGE_PUBLIC_URL", "STORAGE_CLOUDFRONT_URL"]) {
    requireFullUrl(name);
  }
  const forcePathStyle = trimmedEnv("STORAGE_FORCE_PATH_STYLE");
  if (forcePathStyle && forcePathStyle !== "true" && forcePathStyle !== "false") {
    throw new Error(
      `invalid STORAGE_FORCE_PATH_STYLE "${forcePathStyle}" (expected true or false)`,
    );
  }
  const cloudFront = providerEnv(
    "CloudFront",
    ["STORAGE_CLOUDFRONT_URL", "STORAGE_CLOUDFRONT_KEY_PAIR_ID", "STORAGE_CLOUDFRONT_PRIVATE_KEY"],
    trimmedEnv,
  );
  if (!cloudFront && !trimmedEnv("STORAGE_PUBLIC_URL")) {
    throw new Error(
      "incomplete S3 storage configuration: set STORAGE_PUBLIC_URL, or the CloudFront variables it defaults to",
    );
  }
  return {
    region: trimmedEnv("STORAGE_REGION"),
    bucket: trimmedEnv("STORAGE_BUCKET"),
    ...optionalText({
      accessKeyId: "STORAGE_ACCESS_KEY",
      secretAccessKey: "STORAGE_SECRET_KEY",
      endpoint: "STORAGE_ENDPOINT",
      publicBaseUrl: "STORAGE_PUBLIC_URL",
    }),
    ...(forcePathStyle && { forcePathStyle: forcePathStyle === "true" }),
    ...(cloudFront && {
      cloudFront: {
        url: cloudFront.STORAGE_CLOUDFRONT_URL!,
        keyPairId: cloudFront.STORAGE_CLOUDFRONT_KEY_PAIR_ID!,
        privateKey: readCloudFrontKey(cloudFront.STORAGE_CLOUDFRONT_PRIVATE_KEY!),
      },
    }),
    uploadExpirySeconds: 300,
    ...optionalCounts({ uploadExpirySeconds: "STORAGE_UPLOAD_EXPIRY" }),
  };
}

export const VIDEO_PROVIDERS = {
  cloudflare: {
    name: "Cloudflare Stream",
    required: [
      "CLOUDFLARE_STREAM_ACCOUNT_ID",
      "CLOUDFLARE_STREAM_API_TOKEN",
      "CLOUDFLARE_STREAM_CUSTOMER_CODE",
      "CLOUDFLARE_STREAM_SIGNING_KEY_ID",
      "CLOUDFLARE_STREAM_SIGNING_KEY",
    ],
  },
  mux: {
    name: "Mux",
    required: ["MUX_TOKEN_ID", "MUX_TOKEN_SECRET", "MUX_SIGNING_KEY_ID", "MUX_SIGNING_KEY"],
  },
  bunny: {
    name: "Bunny Stream",
    required: [
      "BUNNY_STREAM_LIBRARY_ID",
      "BUNNY_STREAM_API_KEY",
      "BUNNY_STREAM_CDN_HOSTNAME",
      "BUNNY_STREAM_TOKEN_KEY",
    ],
  },
  mediaconvert: {
    name: "AWS MediaConvert",
    required: [
      "AWS_MEDIACONVERT_REGION",
      "AWS_MEDIACONVERT_ROLE_ARN",
      "AWS_MEDIACONVERT_CDN_URL",
      "AWS_MEDIACONVERT_TOKEN_SECRET",
    ],
  },
};

type VideoProvider = keyof typeof VIDEO_PROVIDERS;

const VIDEO_PROVIDER_IDS = Object.keys(VIDEO_PROVIDERS) as VideoProvider[];
const VIDEO_HOST_IDS = ["storage", ...VIDEO_PROVIDER_IDS] as const;

export interface VideoConfig {
  active: (typeof VIDEO_HOST_IDS)[number];
  cloudflare?: CloudflareStreamConfig;
  mux?: MuxConfig;
  bunny?: BunnyStreamConfig;
  mediaconvert?: MediaConvertConfig;
}

function videoProviderEnv(provider: VideoProvider): Record<string, string> | undefined {
  const { name, required } = VIDEO_PROVIDERS[provider];
  return providerEnv(name, required, trimmedEnv);
}

function parseVideoHost(): VideoConfig["active"] | undefined {
  const raw = trimmedEnv("VIDEO_HOST");
  if (!raw) {
    return undefined;
  }
  const id = VIDEO_HOST_IDS.find((host) => host === raw);
  if (!id) {
    throw new Error(`invalid VIDEO_HOST "${raw}" (expected one of ${VIDEO_HOST_IDS.join(", ")})`);
  }
  return id;
}

function activeVideoHost(configured: VideoProvider[]): VideoConfig["active"] {
  const chosen = parseVideoHost();
  if (chosen === undefined) {
    if (configured.length > 1) {
      throw new Error(
        `more than one video provider is configured: set VIDEO_HOST to storage or one of ${configured.join(", ")}`,
      );
    }
    return configured[0] ?? "storage";
  }
  if (chosen !== "storage" && !configured.includes(chosen)) {
    throw new Error(
      `VIDEO_HOST is ${chosen}, which is not configured: set ${VIDEO_PROVIDERS[chosen].required.join(", ")}`,
    );
  }
  return chosen;
}

function requireShape(name: string, value: string, shape: RegExp, expected: string): void {
  if (!shape.test(value)) {
    throw new Error(`invalid ${name} (expected ${expected})`);
  }
}

function requireHeaderSecret(name: string, value: string): void {
  requireShape(name, value, /^[\x21-\x7e]+$/, "no whitespace, control or non-ASCII characters");
}

function mediaConvertCredentials(): MediaConvertConfig["credentials"] {
  const accessKeyId = trimmedEnv("STORAGE_ACCESS_KEY");
  const secretAccessKey = trimmedEnv("STORAGE_SECRET_KEY");
  if (!accessKeyId || !secretAccessKey) {
    return undefined;
  }
  requireHeaderSecret("STORAGE_ACCESS_KEY", accessKeyId);
  requireHeaderSecret("STORAGE_SECRET_KEY", secretAccessKey);
  return { accessKeyId, secretAccessKey };
}

export function loadVideoConfig(
  storage: Pick<StorageConfig, "adapter" | "bucket"> | null,
): VideoConfig {
  const providers: Omit<VideoConfig, "active"> = {};
  const cloudflare = videoProviderEnv("cloudflare");
  if (cloudflare) {
    requireHeaderSecret("CLOUDFLARE_STREAM_API_TOKEN", cloudflare.CLOUDFLARE_STREAM_API_TOKEN!);
    requireShape(
      "CLOUDFLARE_STREAM_CUSTOMER_CODE",
      cloudflare.CLOUDFLARE_STREAM_CUSTOMER_CODE!,
      /^[a-z0-9]+$/,
      "the lower-case letters and digits between customer- and .cloudflarestream.com",
    );
    providers.cloudflare = {
      accountId: cloudflare.CLOUDFLARE_STREAM_ACCOUNT_ID!,
      apiToken: cloudflare.CLOUDFLARE_STREAM_API_TOKEN!,
      customerCode: cloudflare.CLOUDFLARE_STREAM_CUSTOMER_CODE!,
      signingKeyId: cloudflare.CLOUDFLARE_STREAM_SIGNING_KEY_ID!,
      signingKey: cloudflare.CLOUDFLARE_STREAM_SIGNING_KEY!,
      ...optionalCounts({
        maxDurationSeconds: "CLOUDFLARE_STREAM_MAX_DURATION_SECONDS",
        uploadExpirySeconds: "CLOUDFLARE_STREAM_UPLOAD_EXPIRY",
      }),
      ...optionalText({
        webhookSecret: "CLOUDFLARE_STREAM_WEBHOOK_SECRET",
        apiBaseUrl: "CLOUDFLARE_STREAM_API_URL",
      }),
    };
  }
  const mux = videoProviderEnv("mux");
  if (mux) {
    providers.mux = {
      tokenId: mux.MUX_TOKEN_ID!,
      tokenSecret: mux.MUX_TOKEN_SECRET!,
      signingKeyId: mux.MUX_SIGNING_KEY_ID!,
      signingKey: mux.MUX_SIGNING_KEY!,
      ...optionalCounts({ uploadExpirySeconds: "MUX_UPLOAD_EXPIRY" }, 60, 604800),
      ...optionalText({
        corsOrigin: "MUX_CORS_ORIGIN",
        webhookSecret: "MUX_WEBHOOK_SECRET",
        apiBaseUrl: "MUX_API_URL",
      }),
    };
  }
  const bunny = videoProviderEnv("bunny");
  if (bunny) {
    requireHeaderSecret("BUNNY_STREAM_API_KEY", bunny.BUNNY_STREAM_API_KEY!);
    requireShape(
      "BUNNY_STREAM_CDN_HOSTNAME",
      bunny.BUNNY_STREAM_CDN_HOSTNAME!,
      /^[a-z0-9.-]+$/i,
      "a bare host name, such as vz-abc123.b-cdn.net",
    );
    providers.bunny = {
      libraryId: bunny.BUNNY_STREAM_LIBRARY_ID!,
      apiKey: bunny.BUNNY_STREAM_API_KEY!,
      cdnHostname: bunny.BUNNY_STREAM_CDN_HOSTNAME!,
      tokenKey: bunny.BUNNY_STREAM_TOKEN_KEY!,
      ...optionalCounts({ uploadExpirySeconds: "BUNNY_STREAM_UPLOAD_EXPIRY" }),
      ...optionalText({
        webhookKey: "BUNNY_STREAM_WEBHOOK_KEY",
        apiBaseUrl: "BUNNY_STREAM_API_URL",
        cdnBaseUrl: "BUNNY_STREAM_CDN_URL",
      }),
    };
  }
  const mediaconvert = videoProviderEnv("mediaconvert");
  if (mediaconvert) {
    if (!storage) {
      throw new Error(
        "AWS MediaConvert is configured without a storage adapter: it encodes from and into the storage bucket",
      );
    }
    if (storage.adapter !== "s3") {
      throw new Error("AWS MediaConvert needs the S3 storage adapter: set STORAGE_ADAPTER=s3");
    }
    if (Buffer.byteLength(mediaconvert.AWS_MEDIACONVERT_TOKEN_SECRET!) < 32) {
      throw new Error("invalid AWS_MEDIACONVERT_TOKEN_SECRET (expected at least 32 bytes)");
    }
    const credentials = mediaConvertCredentials();
    providers.mediaconvert = {
      region: mediaconvert.AWS_MEDIACONVERT_REGION!,
      roleArn: mediaconvert.AWS_MEDIACONVERT_ROLE_ARN!,
      bucket: storage.bucket,
      cdnUrl: mediaconvert.AWS_MEDIACONVERT_CDN_URL!,
      tokenSecret: mediaconvert.AWS_MEDIACONVERT_TOKEN_SECRET!,
      ...(credentials && { credentials }),
      ...optionalText({
        jobTemplate: "AWS_MEDIACONVERT_JOB_TEMPLATE",
        queue: "AWS_MEDIACONVERT_QUEUE",
        eventsKey: "AWS_MEDIACONVERT_EVENTS_KEY",
        endpoint: "AWS_MEDIACONVERT_ENDPOINT",
      }),
    };
  }
  const configured = VIDEO_PROVIDER_IDS.filter((id) => providers[id] !== undefined);
  return { active: activeVideoHost(configured), ...providers };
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

function parseCount(name: string, min: number, max?: number): number | undefined {
  const raw = process.env[name];
  if (raw === undefined || raw === "") {
    return undefined;
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < min || (max !== undefined && value > max)) {
    const range = max === undefined ? `of at least ${min}` : `from ${min} to ${max}`;
    throw new Error(`invalid ${name} "${raw}" (expected an integer ${range})`);
  }
  return value;
}

function parseDeliveryExpiry(): number {
  return parseCount("DELIVERY_URL_EXPIRY", 1, 604800) ?? 21600;
}

function parseSwitch(name: string): boolean | undefined {
  const raw = process.env[name]?.trim().toLowerCase();
  if (raw === undefined || raw === "") {
    return undefined;
  }
  if (raw === "on" || raw === "true") {
    return true;
  }
  if (raw === "off" || raw === "false") {
    return false;
  }
  throw new Error(`invalid ${name} "${process.env[name]}" (expected on or off)`);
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

export function parseDatabasePool(): NonNullable<ContainerConfig["databasePool"]> {
  const max = parseCount("DATABASE_POOL_MAX", 1);
  const idleTimeoutMillis = parseCount("DATABASE_POOL_IDLE_TIMEOUT_MS", 0);
  const connectionTimeoutMillis = parseCount("DATABASE_POOL_CONNECTION_TIMEOUT_MS", 0);
  const jit = parseSwitch("DATABASE_JIT");
  return {
    ...(max !== undefined && { max }),
    ...(idleTimeoutMillis !== undefined && { idleTimeoutMillis }),
    ...(connectionTimeoutMillis !== undefined && { connectionTimeoutMillis }),
    ...(jit !== undefined && { jit }),
  };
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

const LOG_LEVELS = ["debug", "info", "warn", "error"] as const;
type LogLevel = (typeof LOG_LEVELS)[number];

/** LOG_LEVEL env → logging.level; unset → server default ("info"). */
function parseLogLevel(): LogLevel | undefined {
  const raw = process.env.LOG_LEVEL;
  if (!raw) {
    return undefined;
  }
  if (!(LOG_LEVELS as readonly string[]).includes(raw)) {
    throw new Error(`invalid LOG_LEVEL "${raw}" (expected one of ${LOG_LEVELS.join(", ")})`);
  }
  return raw as LogLevel;
}

export function loadPlatformConfig(): ContainerConfig["platform"] {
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
  const adminAppUrl = process.env.ADMIN_APP_URL ?? clientOrigins[0] ?? "http://localhost:8001";
  return {
    // Mirrors ServerConfig.deliveryExpirySeconds below — loadServerConfig
    // overrides this with the same value; kept here only so this object
    // satisfies Config on its own.
    deliveryExpirySeconds: parseDeliveryExpiry(),
    memberImageMaxBytes: parseMemberImageMaxBytes(),
    memberFileMaxBytes: parseMemberFileMaxBytes(),
    databaseUrl: process.env.DATABASE_URL ?? "",
    databasePool: parseDatabasePool(),
    authBaseURL: apiOrigin,
    authSecret: process.env.BETTER_AUTH_SECRET ?? "",
    trustedOrigins,
    emailBranding: {
      brandName: process.env.BRAND_NAME ?? "Headless LMS",
      baseUrl: adminAppUrl,
    },
    credentialStoreKey: process.env.CREDENTIAL_STORE_KEY ?? "",
    cookieDomain: process.env.AUTH_COOKIE_DOMAIN || undefined,
    secureCookies: process.env.NODE_ENV === "production",
    trustedProxies: parseList("AUTH_TRUSTED_PROXIES"),
    ipAddressHeaders: parseList("AUTH_IP_ADDRESS_HEADERS"),
    adminAppUrl,
    outbox: {
      enabled: (process.env.OUTBOX_ENABLED ?? "true") !== "false",
      concurrency: process.env.OUTBOX_CONCURRENCY
        ? Number(process.env.OUTBOX_CONCURRENCY)
        : undefined,
    },
    logging: {
      level: parseLogLevel(),
    },
    webhookAllowPrivateNetwork: process.env.WEBHOOK_ALLOW_PRIVATE_NETWORK === "true",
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
    // Fastify's per-request access log, one line per request with its id,
    // status and duration. On unless REQUEST_LOGGING=false.
    requestLogging: process.env.REQUEST_LOGGING !== "false",
    deliveryExpirySeconds: parseDeliveryExpiry(),
    memberImageMaxBytes: parseMemberImageMaxBytes(),
    memberFileMaxBytes: parseMemberFileMaxBytes(),
    // LISTEN needs a session connection; behind a transaction-mode pooler
    // point PUBSUB_DATABASE_URL at Postgres directly.
    pubsubDatabaseUrl: process.env.PUBSUB_DATABASE_URL || container.databaseUrl,
    container,
  };
}
