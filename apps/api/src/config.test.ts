import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  loadHatchetClientToken,
  loadPlatformConfig,
  loadPushConfig,
  loadVideoConfig,
  parseList,
  parseMemberImageMaxBytes,
} from "./config.js";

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

describe("loadVideoConfig", () => {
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
    AWS_MEDIACONVERT_TOKEN_SECRET: "secret",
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
  ];
  const STORAGE = { bucket: "lms" };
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

  it("MediaConvert takes its bucket from the storage config", () => {
    Object.assign(process.env, MEDIACONVERT);
    expect(loadVideoConfig(STORAGE)).toStrictEqual({
      active: "mediaconvert",
      mediaconvert: {
        region: "eu-west-1",
        roleArn: "arn:aws:iam::123456789012:role/mediaconvert",
        bucket: "lms",
        cdnUrl: "https://media.example.com/v",
        tokenSecret: "secret",
      },
    });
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
        tokenSecret: "secret",
        jobTemplate: "lms-hls",
        queue: "lms",
        eventsKey: "events",
        endpoint: "http://localhost:1/mediaconvert",
      },
    });
  });
});
