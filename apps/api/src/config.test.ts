import { createPrivateKey, createPublicKey, generateKeyPairSync, verify } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  loadHatchetClientToken,
  loadPlatformConfig,
  loadPushConfig,
  loadServerConfig,
  loadStorageConfig,
  loadVideoConfig,
  loadWorkflowConfig,
  parseList,
  parseMemberImageMaxBytes,
} from "./config.js";
import { buildStorage } from "./storage.js";

const original = process.env.MEMBER_IMAGE_MAX_BYTES;
const PUSH_VARS = [
  "APNS_TEAM_ID",
  "APNS_KEY_ID",
  "APNS_KEY",
  "APNS_BUNDLE_IDS",
  "FCM_SERVICE_ACCOUNT",
  "VAPID_PUBLIC_KEY",
  "VAPID_PRIVATE_KEY",
  "VAPID_SUBJECT",
  "PLATFORM_KEY",
  "PLATFORM_ACCOUNT_EMAIL",
  "PLATFORM_ACCOUNT_NAME",
  "AUTH_TRUSTED_PROXIES",
];
const originalPush = Object.fromEntries(PUSH_VARS.map((name) => [name, process.env[name]]));

afterEach(() => {
  for (const name of PUSH_VARS) {
    if (originalPush[name] === undefined) {
      delete process.env[name];
    } else {
      process.env[name] = originalPush[name];
    }
  }
  if (original === undefined) {
    delete process.env.MEMBER_IMAGE_MAX_BYTES;
  } else {
    process.env.MEMBER_IMAGE_MAX_BYTES = original;
  }
});

describe("parseMemberImageMaxBytes", () => {
  it("defaults to 10 MiB when unset", () => {
    delete process.env.MEMBER_IMAGE_MAX_BYTES;
    expect(parseMemberImageMaxBytes()).toBe(10 * 1024 * 1024);
  });

  it("reads a positive integer", () => {
    process.env.MEMBER_IMAGE_MAX_BYTES = "2097152";
    expect(parseMemberImageMaxBytes()).toBe(2097152);
  });

  it("refuses a value that would disable or break the cap", () => {
    for (const raw of ["10MB", "0", "-1", "1.5"]) {
      process.env.MEMBER_IMAGE_MAX_BYTES = raw;
      expect(() => parseMemberImageMaxBytes()).toThrow("invalid MEMBER_IMAGE_MAX_BYTES");
    }
  });
});

describe("loadHatchetClientToken", () => {
  const original = process.env.HATCHET_CLIENT_TOKEN;

  afterEach(() => {
    if (original === undefined) {
      delete process.env.HATCHET_CLIENT_TOKEN;
    } else {
      process.env.HATCHET_CLIENT_TOKEN = original;
    }
  });

  it("refuses a missing or blank token", () => {
    delete process.env.HATCHET_CLIENT_TOKEN;
    expect(() => loadHatchetClientToken()).toThrow("HATCHET_CLIENT_TOKEN is not set");
    process.env.HATCHET_CLIENT_TOKEN = "   ";
    expect(() => loadHatchetClientToken()).toThrow("HATCHET_CLIENT_TOKEN is not set");
  });

  it("returns the token when one is set", () => {
    process.env.HATCHET_CLIENT_TOKEN = " hatchet-token ";
    expect(loadHatchetClientToken()).toBe("hatchet-token");
  });
});

describe("loadWorkflowConfig", () => {
  const SECRET = "s".repeat(32);
  const VARS = [
    "WORKFLOW_ADAPTER",
    "HATCHET_CLIENT_TOKEN",
    "CLOUDFLARE_WORKFLOWS_URL",
    "CLOUDFLARE_WORKFLOWS_SECRET",
  ];
  const saved = Object.fromEntries(VARS.map((name) => [name, process.env[name]]));

  function set(env: Record<string, string>): void {
    for (const name of VARS) {
      delete process.env[name];
    }
    Object.assign(process.env, env);
  }

  afterEach(() => {
    for (const name of VARS) {
      if (saved[name] === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = saved[name];
      }
    }
  });

  it("is Hatchet by default and needs its token", () => {
    set({});
    expect(() => loadWorkflowConfig()).toThrow("HATCHET_CLIENT_TOKEN is not set");
    set({ HATCHET_CLIENT_TOKEN: "token" });
    expect(loadWorkflowConfig()).toEqual({ adapter: "hatchet" });
  });

  it("reads Cloudflare Workflows without a Hatchet token", () => {
    set({
      WORKFLOW_ADAPTER: "cloudflare",
      CLOUDFLARE_WORKFLOWS_URL: "https://workflows.example.workers.dev",
      CLOUDFLARE_WORKFLOWS_SECRET: SECRET,
    });
    expect(loadWorkflowConfig()).toEqual({
      adapter: "cloudflare",
      cloudflare: { workerUrl: "https://workflows.example.workers.dev", secret: SECRET },
    });
  });

  it("refuses an unknown adapter and an incomplete, insecure or weak configuration", () => {
    set({ WORKFLOW_ADAPTER: "temporal" });
    expect(() => loadWorkflowConfig()).toThrow('invalid WORKFLOW_ADAPTER "temporal"');
    set({ WORKFLOW_ADAPTER: "cloudflare" });
    expect(() => loadWorkflowConfig()).toThrow(
      "set CLOUDFLARE_WORKFLOWS_URL, CLOUDFLARE_WORKFLOWS_SECRET",
    );
    set({ WORKFLOW_ADAPTER: "cloudflare", CLOUDFLARE_WORKFLOWS_SECRET: SECRET });
    expect(() => loadWorkflowConfig()).toThrow("set CLOUDFLARE_WORKFLOWS_URL");
    set({
      WORKFLOW_ADAPTER: "cloudflare",
      CLOUDFLARE_WORKFLOWS_URL: "http://workflows.example.com",
      CLOUDFLARE_WORKFLOWS_SECRET: SECRET,
    });
    expect(() => loadWorkflowConfig()).toThrow("invalid CLOUDFLARE_WORKFLOWS_URL");
    set({
      WORKFLOW_ADAPTER: "cloudflare",
      CLOUDFLARE_WORKFLOWS_URL: "http://localhost:8787",
      CLOUDFLARE_WORKFLOWS_SECRET: "short",
    });
    expect(() => loadWorkflowConfig()).toThrow("invalid CLOUDFLARE_WORKFLOWS_SECRET");
  });
});

describe("loadPushConfig", () => {
  it("configures no provider when no push variable is set", () => {
    for (const name of PUSH_VARS) {
      delete process.env[name];
    }
    expect(loadPushConfig()).toEqual({});
  });

  it("reads each provider whose variables are all set", () => {
    for (const name of PUSH_VARS) {
      delete process.env[name];
    }
    process.env.APNS_TEAM_ID = "TEAM";
    process.env.APNS_KEY_ID = "KEY";
    process.env.APNS_KEY = "-----BEGIN PRIVATE KEY-----\\nabc\\n-----END PRIVATE KEY-----";
    process.env.APNS_BUNDLE_IDS = "com.a.app, com.b.app";
    process.env.VAPID_PUBLIC_KEY = "pub";
    process.env.VAPID_PRIVATE_KEY = "priv";
    process.env.VAPID_SUBJECT = "mailto:ops@example.com";
    expect(loadPushConfig()).toEqual({
      apns: {
        teamId: "TEAM",
        keyId: "KEY",
        key: "-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----",
        bundleIds: ["com.a.app", "com.b.app"],
      },
      webpush: { publicKey: "pub", privateKey: "priv", subject: "mailto:ops@example.com" },
    });
  });

  it("refuses a provider with some of its variables missing, or a service account that is not JSON", () => {
    for (const name of PUSH_VARS) {
      delete process.env[name];
    }
    process.env.VAPID_PUBLIC_KEY = "pub";
    expect(() => loadPushConfig()).toThrow(
      "incomplete Web Push configuration: set VAPID_PRIVATE_KEY, VAPID_SUBJECT",
    );
    delete process.env.VAPID_PUBLIC_KEY;
    process.env.FCM_SERVICE_ACCOUNT = "not json";
    expect(() => loadPushConfig()).toThrow("invalid FCM_SERVICE_ACCOUNT");
    process.env.FCM_SERVICE_ACCOUNT = '{"project_id":"p"}';
    expect(loadPushConfig()).toEqual({ fcm: { serviceAccount: { project_id: "p" } } });
  });
});

describe("loadPlatformConfig", () => {
  it("is off without PLATFORM_KEY", () => {
    delete process.env.PLATFORM_KEY;
    process.env.PLATFORM_ACCOUNT_EMAIL = "platform@example.test";
    expect(loadPlatformConfig()).toBeUndefined();
  });

  it("reads the key and the account", () => {
    process.env.PLATFORM_KEY = "k".repeat(40);
    process.env.PLATFORM_ACCOUNT_EMAIL = "platform@example.test";
    process.env.PLATFORM_ACCOUNT_NAME = "Shop";
    expect(loadPlatformConfig()).toEqual({
      key: "k".repeat(40),
      accountEmail: "platform@example.test",
      accountName: "Shop",
    });
  });

  it("refuses a key without an account email", () => {
    process.env.PLATFORM_KEY = "k".repeat(40);
    delete process.env.PLATFORM_ACCOUNT_EMAIL;
    expect(() => loadPlatformConfig()).toThrow(/PLATFORM_ACCOUNT_EMAIL/);
  });
});

describe("open sign-up and organization creation", () => {
  const NAMES = ["OPEN_SIGN_UP", "OPEN_ORGANIZATION_CREATION"] as const;

  beforeEach(() => {
    for (const name of NAMES) {
      vi.stubEnv(name, "");
    }
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("are left to the server's default when unset", () => {
    const { container } = loadServerConfig();
    expect(container.openSignUp).toBeUndefined();
    expect(container.openOrganizationCreation).toBeUndefined();
  });

  it("are read each on their own", () => {
    vi.stubEnv("OPEN_SIGN_UP", "off");
    vi.stubEnv("OPEN_ORGANIZATION_CREATION", "on");
    const { container } = loadServerConfig();
    expect(container.openSignUp).toBe(false);
    expect(container.openOrganizationCreation).toBe(true);
  });

  it("refuse a value that is neither on nor off", () => {
    for (const name of NAMES) {
      vi.stubEnv(name, "no");
      expect(() => loadServerConfig()).toThrow(`invalid ${name}`);
      vi.stubEnv(name, "");
    }
  });
});

describe("parseList", () => {
  it("is undefined when the variable is unset or empty", () => {
    delete process.env.AUTH_TRUSTED_PROXIES;
    expect(parseList("AUTH_TRUSTED_PROXIES")).toBeUndefined();
    process.env.AUTH_TRUSTED_PROXIES = " , ";
    expect(parseList("AUTH_TRUSTED_PROXIES")).toBeUndefined();
  });

  it("splits on commas and trims", () => {
    process.env.AUTH_TRUSTED_PROXIES = "10.0.0.0/16, 192.0.2.10";
    expect(parseList("AUTH_TRUSTED_PROXIES")).toEqual(["10.0.0.0/16", "192.0.2.10"]);
  });
});

describe("loadStorageConfig", () => {
  const MINIO = {
    STORAGE_ENDPOINT: "minio.internal",
    STORAGE_PORT: "9443",
    STORAGE_USE_SSL: "true",
    STORAGE_ACCESS_KEY: "access",
    STORAGE_SECRET_KEY: "secret",
    STORAGE_REGION: "eu-west-1",
    STORAGE_BUCKET: "lms",
    STORAGE_PUBLIC_URL: "https://cdn.example.com",
    STORAGE_UPLOAD_EXPIRY: "900",
  };
  const S3 = {
    STORAGE_ADAPTER: "s3",
    STORAGE_REGION: "eu-west-1",
    STORAGE_BUCKET: "lms",
    STORAGE_PUBLIC_URL: "https://lms.s3.amazonaws.com",
  };
  const KEYS = { STORAGE_ACCESS_KEY: "access", STORAGE_SECRET_KEY: "secret" };
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const PEM = privateKey.export({ type: "pkcs8", format: "pem" }) as string;
  const PKCS1_PEM = privateKey.export({ type: "pkcs1", format: "pem" }) as string;
  const KEY_MESSAGE =
    "invalid STORAGE_CLOUDFRONT_PRIVATE_KEY (expected an RSA 2048 or ECDSA P-256 private key as a PEM, not base64-encoded, with its line breaks or \\n in their place)";
  const CLOUDFRONT = {
    STORAGE_CLOUDFRONT_URL: "https://media.example.com",
    STORAGE_CLOUDFRONT_KEY_PAIR_ID: "K123",
    STORAGE_CLOUDFRONT_PRIVATE_KEY: PEM.replace(/\n/g, "\\n"),
  };
  const STORAGE_VARS = [
    ...Object.keys({ ...MINIO, ...S3, ...CLOUDFRONT }),
    "STORAGE_FORCE_PATH_STYLE",
  ];
  const saved = Object.fromEntries(STORAGE_VARS.map((name) => [name, process.env[name]]));

  beforeEach(() => {
    for (const name of STORAGE_VARS) {
      delete process.env[name];
    }
  });

  afterEach(() => {
    for (const name of STORAGE_VARS) {
      if (saved[name] === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = saved[name];
      }
    }
  });

  const startupError = (): Error => {
    try {
      loadStorageConfig();
    } catch (err) {
      return err as Error;
    }
    throw new Error("loadStorageConfig did not throw");
  };

  it("no STORAGE_ADAPTER gives the MinIO config it gave before", () => {
    const defaults = {
      endPoint: "localhost",
      port: 8006,
      useSSL: false,
      accessKey: "minioadmin",
      secretKey: "minioadmin",
      region: "us-east-1",
      bucket: "headless-lms",
      uploadExpirySeconds: 300,
    };
    expect(loadStorageConfig()).toStrictEqual({
      adapter: "minio",
      bucket: "headless-lms",
      minio: defaults,
    });
    Object.assign(process.env, MINIO);
    expect(loadStorageConfig()).toStrictEqual({
      adapter: "minio",
      bucket: "lms",
      minio: {
        endPoint: "minio.internal",
        port: 9443,
        useSSL: true,
        accessKey: "access",
        secretKey: "secret",
        region: "eu-west-1",
        bucket: "lms",
        publicUrl: "https://cdn.example.com",
        uploadExpirySeconds: 900,
      },
    });
  });

  it("an empty STORAGE_ADAPTER and minio both give the MinIO config", () => {
    Object.assign(process.env, MINIO);
    const unset = loadStorageConfig();
    for (const value of ["", " ", "minio", " minio "]) {
      process.env.STORAGE_ADAPTER = value;
      expect(loadStorageConfig()).toStrictEqual(unset);
    }
  });

  it("STORAGE_ADAPTER=s3 maps every variable of the table", () => {
    Object.assign(process.env, S3, KEYS, CLOUDFRONT, {
      STORAGE_ENDPOINT: "https://objects.example.com:9000",
      STORAGE_FORCE_PATH_STYLE: "true",
      STORAGE_UPLOAD_EXPIRY: "900",
    });
    expect(loadStorageConfig()).toStrictEqual({
      adapter: "s3",
      bucket: "lms",
      s3: {
        region: "eu-west-1",
        bucket: "lms",
        accessKeyId: "access",
        secretAccessKey: "secret",
        endpoint: "https://objects.example.com:9000",
        forcePathStyle: true,
        publicBaseUrl: "https://lms.s3.amazonaws.com",
        cloudFront: {
          url: "https://media.example.com",
          keyPairId: "K123",
          privateKey: PEM,
        },
        uploadExpirySeconds: 900,
      },
    });
  });

  it("s3 with only region and bucket and a public URL", () => {
    Object.assign(process.env, S3);
    expect(loadStorageConfig()).toStrictEqual({
      adapter: "s3",
      bucket: "lms",
      s3: {
        region: "eu-west-1",
        bucket: "lms",
        publicBaseUrl: "https://lms.s3.amazonaws.com",
        uploadExpirySeconds: 300,
      },
    });
  });

  it("s3 values are trimmed and an empty one counts as unset", () => {
    Object.assign(process.env, {
      STORAGE_ADAPTER: " s3 ",
      STORAGE_REGION: " eu-west-1 ",
      STORAGE_BUCKET: " lms\n",
      STORAGE_PUBLIC_URL: " https://lms.s3.amazonaws.com ",
      STORAGE_ACCESS_KEY: "",
      STORAGE_SECRET_KEY: " ",
      STORAGE_ENDPOINT: " ",
      STORAGE_FORCE_PATH_STYLE: "",
      STORAGE_UPLOAD_EXPIRY: " ",
      STORAGE_CLOUDFRONT_URL: "",
      STORAGE_CLOUDFRONT_KEY_PAIR_ID: " ",
      STORAGE_CLOUDFRONT_PRIVATE_KEY: "",
    });
    expect(loadStorageConfig()).toStrictEqual({
      adapter: "s3",
      bucket: "lms",
      s3: {
        region: "eu-west-1",
        bucket: "lms",
        publicBaseUrl: "https://lms.s3.amazonaws.com",
        uploadExpirySeconds: 300,
      },
    });
  });

  it("s3 without a region", () => {
    Object.assign(process.env, S3, { STORAGE_REGION: " " });
    expect(() => loadStorageConfig()).toThrow(
      "incomplete S3 storage configuration: set STORAGE_REGION",
    );
  });

  it("s3 without a bucket", () => {
    Object.assign(process.env, S3, { STORAGE_BUCKET: "" });
    expect(() => loadStorageConfig()).toThrow(
      "incomplete S3 storage configuration: set STORAGE_BUCKET",
    );
  });

  it("s3 with one of the two keys", () => {
    for (const [name, value] of Object.entries(KEYS)) {
      delete process.env.STORAGE_ACCESS_KEY;
      delete process.env.STORAGE_SECRET_KEY;
      Object.assign(process.env, S3, { [name]: value });
      expect(() => loadStorageConfig()).toThrow(/STORAGE_ACCESS_KEY.*STORAGE_SECRET_KEY/);
    }
  });

  it("s3 with a bare host as endpoint", () => {
    Object.assign(process.env, S3);
    for (const endpoint of ["localhost", "localhost:9000", "ftp://localhost", "http://"]) {
      process.env.STORAGE_ENDPOINT = endpoint;
      expect(() => loadStorageConfig()).toThrow(/STORAGE_ENDPOINT.*full URL/);
    }
  });

  it("s3 with a public or CloudFront URL that is not a full URL", () => {
    for (const name of ["STORAGE_PUBLIC_URL", "STORAGE_CLOUDFRONT_URL"]) {
      for (const value of ["media.example.com", "//media.example.com", "s3://lms", "https://"]) {
        Object.assign(process.env, S3, CLOUDFRONT, { [name]: value });
        expect(() => loadStorageConfig()).toThrow(new RegExp(`${name}.*full URL`));
      }
    }
  });

  it("a refused URL is not shown in the message", () => {
    for (const name of ["STORAGE_ENDPOINT", "STORAGE_PUBLIC_URL", "STORAGE_CLOUDFRONT_URL"]) {
      Object.assign(process.env, S3, CLOUDFRONT, {
        STORAGE_ENDPOINT: "",
        [name]: "ftp://user:hunter2@files.example.net",
      });
      const { message } = startupError();
      expect(message).toContain(name);
      expect(message).not.toMatch(/user|hunter2|files\.example\.net/);
    }
  });

  it("s3 with a path style that is not true or false", () => {
    Object.assign(process.env, S3, { STORAGE_FORCE_PATH_STYLE: "false" });
    expect(loadStorageConfig()).toMatchObject({ s3: { forcePathStyle: false } });
    process.env.STORAGE_FORCE_PATH_STYLE = "yes";
    expect(() => loadStorageConfig()).toThrow(
      'invalid STORAGE_FORCE_PATH_STYLE "yes" (expected true or false)',
    );
  });

  it("s3 with an upload expiry that is not a positive integer", () => {
    Object.assign(process.env, S3, { STORAGE_UPLOAD_EXPIRY: "5m" });
    expect(() => loadStorageConfig()).toThrow('invalid STORAGE_UPLOAD_EXPIRY "5m"');
  });

  it("s3 with two of the three CloudFront variables", () => {
    for (const missing of Object.keys(CLOUDFRONT)) {
      Object.assign(process.env, S3, CLOUDFRONT, { [missing]: "" });
      expect(() => loadStorageConfig()).toThrow(
        `incomplete CloudFront configuration: set ${missing}`,
      );
    }
  });

  it("s3 with neither a public URL nor CloudFront", () => {
    Object.assign(process.env, S3, { STORAGE_PUBLIC_URL: "" });
    expect(() => loadStorageConfig()).toThrow("STORAGE_PUBLIC_URL");
  });

  it("s3 with CloudFront needs no public URL", () => {
    Object.assign(process.env, S3, CLOUDFRONT, { STORAGE_PUBLIC_URL: "" });
    const storage = loadStorageConfig();
    expect(storage).toMatchObject({ s3: { cloudFront: { url: "https://media.example.com" } } });
    expect(storage).not.toHaveProperty("s3.publicBaseUrl");
  });

  it("a CloudFront key loads with real or written line breaks", () => {
    for (const pem of [PEM, PKCS1_PEM]) {
      for (const lineBreak of ["\n", "\r\n", "\\n", "\\r\\n"]) {
        Object.assign(process.env, S3, CLOUDFRONT, {
          STORAGE_CLOUDFRONT_PRIVATE_KEY: pem.replace(/\n/g, lineBreak),
        });
        const storage = loadStorageConfig();
        const loaded = storage.adapter === "s3" ? storage.s3.cloudFront!.privateKey : "";
        expect(createPrivateKey(loaded).equals(privateKey)).toBe(true);
      }
    }
  });

  it("a CloudFront key that is not a PEM private key fails startup without showing it", () => {
    const publicPem = generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey.export({
      type: "spki",
      format: "pem",
    }) as string;
    for (const value of [
      Buffer.from(PEM).toString("base64"),
      "-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----",
      PEM.replace(/\n/g, " "),
      PEM.slice(0, 400),
      publicPem,
    ]) {
      Object.assign(process.env, S3, CLOUDFRONT, { STORAGE_CLOUDFRONT_PRIVATE_KEY: value });
      const error = startupError();
      expect(error.message).toBe(KEY_MESSAGE);
      expect(error.cause).toBeUndefined();
    }
  });

  it("a CloudFront key of a type CloudFront accepts signs a file link", async () => {
    const ec = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey;
    for (const pem of [
      PEM,
      PKCS1_PEM,
      ec.export({ type: "pkcs8", format: "pem" }) as string,
      ec.export({ type: "sec1", format: "pem" }) as string,
    ]) {
      Object.assign(process.env, S3, CLOUDFRONT, { STORAGE_CLOUDFRONT_PRIVATE_KEY: pem });
      const link = await buildStorage(loadStorageConfig()).presignDownload({
        key: "a.mp4",
        expiresInSeconds: 60,
      });
      const { searchParams } = new URL(link);
      const policy = JSON.stringify({
        Statement: [
          {
            Resource: link.slice(0, link.indexOf("&Expires=")),
            Condition: { DateLessThan: { "AWS:EpochTime": Number(searchParams.get("Expires")) } },
          },
        ],
      });
      const signature = searchParams
        .get("Signature")!
        .replace(/-/g, "+")
        .replace(/_/g, "=")
        .replace(/~/g, "/");
      expect(
        verify("sha1", Buffer.from(policy), createPublicKey(pem), Buffer.from(signature, "base64")),
      ).toBe(true);
    }
  });

  it("a CloudFront key of a type CloudFront does not accept fails startup", () => {
    const refused = {
      ed25519: generateKeyPairSync("ed25519").privateKey,
      "rsa-pss": generateKeyPairSync("rsa-pss", { modulusLength: 2048 }).privateKey,
      "rsa 4096": generateKeyPairSync("rsa", { modulusLength: 4096 }).privateKey,
      "ec p-384": generateKeyPairSync("ec", { namedCurve: "P-384" }).privateKey,
    };
    for (const [type, key] of Object.entries(refused)) {
      Object.assign(process.env, S3, CLOUDFRONT, {
        STORAGE_CLOUDFRONT_PRIVATE_KEY: key.export({ type: "pkcs8", format: "pem" }),
      });
      expect(startupError().message, type).toBe(KEY_MESSAGE);
    }
  });

  it("an unknown STORAGE_ADAPTER", () => {
    process.env.STORAGE_ADAPTER = "gcs";
    expect(() => loadStorageConfig()).toThrow(
      'invalid STORAGE_ADAPTER "gcs" (expected one of minio, s3)',
    );
  });
});

describe("DELIVERY_URL_EXPIRY", () => {
  const saved = process.env.DELIVERY_URL_EXPIRY;

  afterEach(() => {
    if (saved === undefined) {
      delete process.env.DELIVERY_URL_EXPIRY;
    } else {
      process.env.DELIVERY_URL_EXPIRY = saved;
    }
  });

  const lifetimes = () => {
    const { deliveryExpirySeconds, container } = loadServerConfig();
    return [deliveryExpirySeconds, container.deliveryExpirySeconds];
  };

  it("is six hours when unset or empty", () => {
    delete process.env.DELIVERY_URL_EXPIRY;
    expect(lifetimes()).toEqual([21600, 21600]);
    process.env.DELIVERY_URL_EXPIRY = "";
    expect(lifetimes()).toEqual([21600, 21600]);
  });

  it("takes a whole number of seconds up to seven days", () => {
    for (const seconds of [1, 3600, 604800]) {
      process.env.DELIVERY_URL_EXPIRY = String(seconds);
      expect(lifetimes()).toEqual([seconds, seconds]);
    }
  });

  it.each(["6h", "0", "-1", "90.5", "604801", " "])("%j fails startup", (value) => {
    process.env.DELIVERY_URL_EXPIRY = value;
    expect(() => loadServerConfig()).toThrow(
      `invalid DELIVERY_URL_EXPIRY "${value}" (expected an integer from 1 to 604800)`,
    );
  });
});

describe("loadVideoConfig", () => {
  const TOKEN_SECRET = "0123456789abcdef0123456789abcdef";
  const CLOUDFLARE = {
    CLOUDFLARE_STREAM_ACCOUNT_ID: "account",
    CLOUDFLARE_STREAM_API_TOKEN: "token",
    CLOUDFLARE_STREAM_CUSTOMER_CODE: "code",
    CLOUDFLARE_STREAM_SIGNING_KEY_ID: "key-id",
    CLOUDFLARE_STREAM_SIGNING_KEY: "key",
  };
  const MUX = {
    MUX_TOKEN_ID: "token-id",
    MUX_TOKEN_SECRET: "token-secret",
    MUX_SIGNING_KEY_ID: "key-id",
    MUX_SIGNING_KEY: "key",
  };
  const BUNNY = {
    BUNNY_STREAM_LIBRARY_ID: "library",
    BUNNY_STREAM_API_KEY: "api-key",
    BUNNY_STREAM_CDN_HOSTNAME: "vz-abc123.b-cdn.net",
    BUNNY_STREAM_TOKEN_KEY: "token-key",
  };
  const MEDIACONVERT = {
    AWS_MEDIACONVERT_REGION: "eu-west-1",
    AWS_MEDIACONVERT_ROLE_ARN: "arn:aws:iam::123456789012:role/mediaconvert",
    AWS_MEDIACONVERT_CDN_URL: "https://media.example.com/v",
    AWS_MEDIACONVERT_TOKEN_SECRET: TOKEN_SECRET,
  };
  const OPTIONAL = [
    "VIDEO_HOST",
    "CLOUDFLARE_STREAM_MAX_DURATION_SECONDS",
    "CLOUDFLARE_STREAM_UPLOAD_EXPIRY",
    "CLOUDFLARE_STREAM_WEBHOOK_SECRET",
    "CLOUDFLARE_STREAM_API_URL",
    "MUX_CORS_ORIGIN",
    "MUX_UPLOAD_EXPIRY",
    "MUX_WEBHOOK_SECRET",
    "MUX_API_URL",
    "BUNNY_STREAM_UPLOAD_EXPIRY",
    "BUNNY_STREAM_WEBHOOK_KEY",
    "BUNNY_STREAM_API_URL",
    "AWS_MEDIACONVERT_JOB_TEMPLATE",
    "AWS_MEDIACONVERT_QUEUE",
    "AWS_MEDIACONVERT_EVENTS_KEY",
    "AWS_MEDIACONVERT_ENDPOINT",
  ];
  const VIDEO_VARS = [
    ...Object.keys({ ...CLOUDFLARE, ...MUX, ...BUNNY, ...MEDIACONVERT }),
    ...OPTIONAL,
    "STORAGE_ACCESS_KEY",
    "STORAGE_SECRET_KEY",
  ];
  const STORAGE = { adapter: "s3", bucket: "lms" } as const;
  const saved = Object.fromEntries(VIDEO_VARS.map((name) => [name, process.env[name]]));

  beforeEach(() => {
    for (const name of VIDEO_VARS) {
      delete process.env[name];
    }
  });

  afterEach(() => {
    for (const name of VIDEO_VARS) {
      if (saved[name] === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = saved[name];
      }
    }
  });

  it("no provider variables means the storage host", () => {
    expect(loadVideoConfig(STORAGE)).toStrictEqual({ active: "storage" });
  });

  it("one configured provider is the active host", () => {
    Object.assign(process.env, MUX);
    expect(loadVideoConfig(STORAGE)).toStrictEqual({
      active: "mux",
      mux: {
        tokenId: "token-id",
        tokenSecret: "token-secret",
        signingKeyId: "key-id",
        signingKey: "key",
      },
    });
  });

  it("some of a provider's variables fail startup and name the missing ones", () => {
    process.env.MUX_TOKEN_ID = "token-id";
    expect(() => loadVideoConfig(STORAGE)).toThrow(
      "incomplete Mux configuration: set MUX_TOKEN_SECRET, MUX_SIGNING_KEY_ID, MUX_SIGNING_KEY",
    );
  });

  it("two configured providers without VIDEO_HOST fail startup", () => {
    Object.assign(process.env, CLOUDFLARE, MUX);
    expect(() => loadVideoConfig(STORAGE)).toThrow(/set VIDEO_HOST.*cloudflare, mux/);
  });

  it("VIDEO_HOST picks among configured providers and the rest stay configured", () => {
    Object.assign(process.env, CLOUDFLARE, MUX, { VIDEO_HOST: "cloudflare" });
    const video = loadVideoConfig(STORAGE);
    expect(video.active).toBe("cloudflare");
    expect(video.cloudflare).toBeDefined();
    expect(video.mux).toBeDefined();
  });

  it("VIDEO_HOST=storage keeps a configured provider wired", () => {
    Object.assign(process.env, MUX, { VIDEO_HOST: "storage" });
    const video = loadVideoConfig(STORAGE);
    expect(video.active).toBe("storage");
    expect(video.mux).toBeDefined();
  });

  it("VIDEO_HOST naming a provider that is not configured fails startup", () => {
    Object.assign(process.env, MUX, { VIDEO_HOST: "bunny" });
    expect(() => loadVideoConfig(STORAGE)).toThrow(
      "VIDEO_HOST is bunny, which is not configured: set BUNNY_STREAM_LIBRARY_ID, BUNNY_STREAM_API_KEY, BUNNY_STREAM_CDN_HOSTNAME, BUNNY_STREAM_TOKEN_KEY",
    );
  });

  it("VIDEO_HOST with an unknown id fails startup", () => {
    process.env.VIDEO_HOST = "vimeo";
    expect(() => loadVideoConfig(STORAGE)).toThrow(
      'invalid VIDEO_HOST "vimeo" (expected one of storage, cloudflare, mux, bunny, mediaconvert)',
    );
  });

  it("MediaConvert with the S3 adapter", () => {
    Object.assign(process.env, MEDIACONVERT);
    expect(loadVideoConfig(STORAGE)).toStrictEqual({
      active: "mediaconvert",
      mediaconvert: {
        region: "eu-west-1",
        roleArn: "arn:aws:iam::123456789012:role/mediaconvert",
        bucket: "lms",
        cdnUrl: "https://media.example.com/v",
        tokenSecret: TOKEN_SECRET,
      },
    });
  });

  it("MediaConvert calls with the storage keys when both are set", () => {
    Object.assign(process.env, MEDIACONVERT, {
      STORAGE_ACCESS_KEY: " AKIAEXAMPLE ",
      STORAGE_SECRET_KEY: "storage-secret\n",
    });
    expect(loadVideoConfig(STORAGE).mediaconvert?.credentials).toStrictEqual({
      accessKeyId: "AKIAEXAMPLE",
      secretAccessKey: "storage-secret",
    });
  });

  it.each([
    { STORAGE_ACCESS_KEY: "AKIAEXAMPLE" },
    { STORAGE_SECRET_KEY: "storage-secret" },
    { STORAGE_ACCESS_KEY: " ", STORAGE_SECRET_KEY: " " },
  ])("MediaConvert is left to the default AWS chain without both storage keys", (keys) => {
    Object.assign(process.env, MEDIACONVERT, keys);
    expect(loadVideoConfig(STORAGE).mediaconvert).not.toHaveProperty("credentials");
  });

  it.each<[string, Record<string, string>, string[], string]>([
    [
      "CLOUDFLARE_STREAM_API_TOKEN",
      CLOUDFLARE,
      ["hush hush", "hush\nhush", "hush\u0001hush", "hushé"],
      "expected no whitespace, control or non-ASCII characters",
    ],
    [
      "CLOUDFLARE_STREAM_CUSTOMER_CODE",
      CLOUDFLARE,
      ["customer-abc.cloudflarestream.com", "ABC", "a b"],
      "expected the lower-case letters and digits between customer- and .cloudflarestream.com",
    ],
    [
      "BUNNY_STREAM_API_KEY",
      BUNNY,
      ["hush hush", "hush\r\nhush", "hush\u007f"],
      "expected no whitespace, control or non-ASCII characters",
    ],
    [
      "BUNNY_STREAM_CDN_HOSTNAME",
      BUNNY,
      ["https://vz-abc123.b-cdn.net", "vz-abc123.b-cdn.net/", "vz abc123"],
      "expected a bare host name, such as vz-abc123.b-cdn.net",
    ],
    [
      "AWS_MEDIACONVERT_TOKEN_SECRET",
      MEDIACONVERT,
      ["hush", "h".repeat(31), "é".repeat(15)],
      "expected at least 32 bytes",
    ],
    [
      "STORAGE_SECRET_KEY",
      { ...MEDIACONVERT, STORAGE_ACCESS_KEY: "AKIAEXAMPLE" },
      ["hush hush"],
      "expected no whitespace, control or non-ASCII characters",
    ],
  ])("%s is refused by its own name, without its value", (name, provider, values, expected) => {
    for (const value of values) {
      Object.assign(process.env, provider, { [name]: value });
      expect(() => loadVideoConfig(STORAGE)).toThrow(new Error(`invalid ${name} (${expected})`));
    }
  });

  it("a token secret is measured in bytes", () => {
    Object.assign(process.env, MEDIACONVERT, {
      AWS_MEDIACONVERT_TOKEN_SECRET: "é".repeat(16),
    });
    expect(loadVideoConfig(STORAGE).mediaconvert?.tokenSecret).toBe("é".repeat(16));
  });

  it.each<[string, Record<string, string>, string[], string]>([
    ["MUX_UPLOAD_EXPIRY", MUX, ["59", "604801", "90.5"], "an integer from 60 to 604800"],
    ["BUNNY_STREAM_UPLOAD_EXPIRY", BUNNY, ["0", "-1", "1.5"], "an integer of at least 1"],
    ["CLOUDFLARE_STREAM_UPLOAD_EXPIRY", CLOUDFLARE, ["0", "1.5"], "an integer of at least 1"],
    ["CLOUDFLARE_STREAM_MAX_DURATION_SECONDS", CLOUDFLARE, ["0"], "an integer of at least 1"],
  ])("%s out of its range fails startup", (name, provider, values, expected) => {
    for (const value of values) {
      Object.assign(process.env, provider, { [name]: value });
      expect(() => loadVideoConfig(STORAGE)).toThrow(
        `invalid ${name} "${value}" (expected ${expected})`,
      );
    }
  });

  it("MediaConvert with the MinIO adapter", () => {
    const minio = { adapter: "minio", bucket: "lms" } as const;
    const message = "AWS MediaConvert needs the S3 storage adapter: set STORAGE_ADAPTER=s3";
    Object.assign(process.env, MEDIACONVERT);
    expect(() => loadVideoConfig(minio)).toThrow(message);
    process.env.VIDEO_HOST = "storage";
    expect(() => loadVideoConfig(minio)).toThrow(message);
  });

  it("the other providers do not care which storage adapter", () => {
    Object.assign(process.env, CLOUDFLARE);
    for (const adapter of ["minio", "s3"] as const) {
      expect(loadVideoConfig({ adapter, bucket: "lms" }).active).toBe("cloudflare");
    }
  });

  it("MediaConvert without a storage adapter fails startup", () => {
    Object.assign(process.env, MEDIACONVERT);
    expect(() => loadVideoConfig(null)).toThrow(/AWS MediaConvert.*storage adapter/);
  });

  it("numbers are parsed and a bad one fails startup", () => {
    Object.assign(process.env, MUX, { MUX_UPLOAD_EXPIRY: "3600" });
    expect(loadVideoConfig(STORAGE).mux?.uploadExpirySeconds).toBe(3600);
    process.env.MUX_UPLOAD_EXPIRY = "abc";
    expect(() => loadVideoConfig(STORAGE)).toThrow('invalid MUX_UPLOAD_EXPIRY "abc"');
  });

  it("a required value of only spaces is reported as missing", () => {
    Object.assign(process.env, MUX, { MUX_TOKEN_ID: " ", MUX_SIGNING_KEY: "\n" });
    expect(() => loadVideoConfig(STORAGE)).toThrow(
      "incomplete Mux configuration: set MUX_TOKEN_ID, MUX_SIGNING_KEY",
    );
  });

  it("a provider whose values are only spaces is not configured", () => {
    for (const name of Object.keys(MUX)) {
      process.env[name] = " ";
    }
    expect(loadVideoConfig(STORAGE)).toStrictEqual({ active: "storage" });
  });

  it("values reach their options without the spaces around them", () => {
    Object.assign(process.env, MUX, {
      MUX_TOKEN_ID: " token-id ",
      MUX_CORS_ORIGIN: " https://admin.example.com\n",
      MUX_UPLOAD_EXPIRY: " 3600 ",
    });
    expect(loadVideoConfig(STORAGE).mux).toMatchObject({
      tokenId: "token-id",
      corsOrigin: "https://admin.example.com",
      uploadExpirySeconds: 3600,
    });
  });

  it("an optional value of only spaces is left to the adapter", () => {
    Object.assign(process.env, MUX, { MUX_WEBHOOK_SECRET: " ", MUX_UPLOAD_EXPIRY: " " });
    const { mux } = loadVideoConfig(STORAGE);
    expect(mux).not.toHaveProperty("webhookSecret");
    expect(mux).not.toHaveProperty("uploadExpirySeconds");
  });

  it("a line break inside a signing key is kept", () => {
    Object.assign(process.env, MUX, { MUX_SIGNING_KEY: "\nLS0tLS1C\nRUdJTiBQ\n" });
    expect(loadVideoConfig(STORAGE).mux?.signingKey).toBe("LS0tLS1C\nRUdJTiBQ");
  });

  it("every variable of every provider reaches its option", () => {
    Object.assign(process.env, CLOUDFLARE, MUX, BUNNY, MEDIACONVERT, {
      VIDEO_HOST: "bunny",
      CLOUDFLARE_STREAM_MAX_DURATION_SECONDS: "7200",
      CLOUDFLARE_STREAM_UPLOAD_EXPIRY: "1800",
      CLOUDFLARE_STREAM_WEBHOOK_SECRET: "cloudflare-hook",
      CLOUDFLARE_STREAM_API_URL: "http://localhost:1/cloudflare",
      MUX_CORS_ORIGIN: "https://admin.example.com",
      MUX_UPLOAD_EXPIRY: "3600",
      MUX_WEBHOOK_SECRET: "mux-hook",
      MUX_API_URL: "http://localhost:1/mux",
      BUNNY_STREAM_UPLOAD_EXPIRY: "5400",
      BUNNY_STREAM_WEBHOOK_KEY: "bunny-hook",
      BUNNY_STREAM_API_URL: "http://localhost:1/bunny",
      AWS_MEDIACONVERT_JOB_TEMPLATE: "lms-hls",
      AWS_MEDIACONVERT_QUEUE: "lms",
      AWS_MEDIACONVERT_EVENTS_KEY: "events",
      AWS_MEDIACONVERT_ENDPOINT: "http://localhost:1/mediaconvert",
    });
    expect(loadVideoConfig(STORAGE)).toStrictEqual({
      active: "bunny",
      cloudflare: {
        accountId: "account",
        apiToken: "token",
        customerCode: "code",
        signingKeyId: "key-id",
        signingKey: "key",
        maxDurationSeconds: 7200,
        uploadExpirySeconds: 1800,
        webhookSecret: "cloudflare-hook",
        apiBaseUrl: "http://localhost:1/cloudflare",
      },
      mux: {
        tokenId: "token-id",
        tokenSecret: "token-secret",
        signingKeyId: "key-id",
        signingKey: "key",
        corsOrigin: "https://admin.example.com",
        uploadExpirySeconds: 3600,
        webhookSecret: "mux-hook",
        apiBaseUrl: "http://localhost:1/mux",
      },
      bunny: {
        libraryId: "library",
        apiKey: "api-key",
        cdnHostname: "vz-abc123.b-cdn.net",
        tokenKey: "token-key",
        uploadExpirySeconds: 5400,
        webhookKey: "bunny-hook",
        apiBaseUrl: "http://localhost:1/bunny",
      },
      mediaconvert: {
        region: "eu-west-1",
        roleArn: "arn:aws:iam::123456789012:role/mediaconvert",
        bucket: "lms",
        cdnUrl: "https://media.example.com/v",
        tokenSecret: TOKEN_SECRET,
        jobTemplate: "lms-hls",
        queue: "lms",
        eventsKey: "events",
        endpoint: "http://localhost:1/mediaconvert",
      },
    });
  });
});
