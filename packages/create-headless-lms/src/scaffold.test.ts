import { describe, it, expect, afterEach } from "vitest";
import { mkdtemp, readFile, rm, mkdir, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scaffold } from "./scaffold.js";
import { validateName } from "./args.js";
import { bucketName, defaultAnswers } from "./answers.js";

let dirs: string[] = [];
async function scratch(): Promise<string> {
  const d = await mkdtemp(join(tmpdir(), "chl-test-"));
  dirs.push(d);
  return d;
}
afterEach(async () => {
  await Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true })));
  dirs = [];
});

describe("the scaffolded configuration", () => {
  const saved = process.env.DELIVERY_URL_EXPIRY;

  afterEach(() => {
    if (saved === undefined) {
      delete process.env.DELIVERY_URL_EXPIRY;
    } else {
      process.env.DELIVERY_URL_EXPIRY = saved;
    }
  });

  async function lifetimeOf(value: string | undefined): Promise<number> {
    if (value === undefined) {
      delete process.env.DELIVERY_URL_EXPIRY;
    } else {
      process.env.DELIVERY_URL_EXPIRY = value;
    }
    const template = new URL("../templates/src/config.ts", import.meta.url).href;
    const { loadServerConfig } = await import(template);
    return loadServerConfig().deliveryExpirySeconds;
  }

  it("takes DELIVERY_URL_EXPIRY from 1 to 604800, and six hours when it is unset or empty", async () => {
    expect(await lifetimeOf(undefined)).toBe(21600);
    expect(await lifetimeOf("")).toBe(21600);
    expect(await lifetimeOf("1")).toBe(1);
    expect(await lifetimeOf("604800")).toBe(604800);
  });

  it.each(["6h", "0", "-1", "90.5", "604801", " "])(
    "a DELIVERY_URL_EXPIRY of %j stops startup and names the variable",
    async (value) => {
      await expect(lifetimeOf(value)).rejects.toThrow(
        `invalid DELIVERY_URL_EXPIRY "${value}" (expected an integer from 1 to 604800)`,
      );
    },
  );
});

describe("bucketName", () => {
  it.each([
    ["my-lms", "my-lms"],
    ["lms", "lms"],
    ["my_lms", "my-lms"],
    ["my.lms", "my-lms"],
    ["my.-_lms", "my-lms"],
    ["192.168.1.1", "192-168-1-1"],
    ["my-lms-", "my-lms"],
    ["a", "a-lms"],
    ["1", "1-lms"],
    ["a--", "a-lms"],
    ["a".repeat(214), "a".repeat(63)],
    [`${"a".repeat(62)}-b`, "a".repeat(62)],
  ])("turns the project name %s into a valid bucket name", (name, bucket) => {
    expect(validateName(name)).toBeUndefined();
    expect(bucketName(name)).toBe(bucket);
    expect(bucket).toMatch(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/);
  });
});

describe("scaffold", () => {
  it("writes the full installation with defaults", async () => {
    const target = join(await scratch(), "my-lms");
    await scaffold(defaultAnswers("my-lms"), target);
    for (const f of [
      "package.json",
      "tsconfig.json",
      "tsdown.config.ts",
      ".gitignore",
      ".env",
      ".env.example",
      "docker-compose.yml",
      "README.md",
      "src/main.ts",
      "src/config.ts",
      "src/plugins/README.md",
    ]) {
      expect(existsSync(join(target, f)), f).toBe(true);
    }
  });

  it("generates real secrets in .env and blanks them in .env.example", async () => {
    const target = join(await scratch(), "my-lms");
    await scaffold(defaultAnswers("my-lms"), target);
    const env = await readFile(join(target, ".env"), "utf8");
    const example = await readFile(join(target, ".env.example"), "utf8");
    const secret = env.match(/^BETTER_AUTH_SECRET=(.+)$/m)?.[1] ?? "";
    const storeKey = env.match(/^CREDENTIAL_STORE_KEY=(.+)$/m)?.[1] ?? "";
    // 32 random bytes, base64 → 44 chars ending in "="
    expect(secret).toMatch(/^[A-Za-z0-9+/]{43}=$/);
    expect(storeKey).toMatch(/^[A-Za-z0-9+/]{43}=$/);
    expect(secret).not.toBe(storeKey);
    expect(example).toMatch(/^BETTER_AUTH_SECRET=$/m);
    expect(example).toMatch(/^CREDENTIAL_STORE_KEY=$/m);
  });

  it("docker db answer produces matching DATABASE_URL and compose service", async () => {
    const target = join(await scratch(), "my-lms");
    await scaffold(defaultAnswers("my-lms"), target);
    const env = await readFile(join(target, ".env"), "utf8");
    expect(env).toContain("DATABASE_URL=postgres://postgres:postgres@localhost:8005/my_lms");
    const compose = await readFile(join(target, "docker-compose.yml"), "utf8");
    expect(compose).toContain("postgres:17");
    expect(compose).toMatch(/image: rustfs\/rustfs:\d+\.\d+\.\d+$/m);
  });

  it("the RustFS bucket is named after the project, the same in .env and .env.example", async () => {
    const target = join(await scratch(), "my-lms");
    await scaffold(defaultAnswers("my-lms"), target);
    for (const file of [".env", ".env.example"]) {
      expect(await readFile(join(target, file), "utf8"), file).toMatch(/^STORAGE_BUCKET=my-lms$/m);
    }
  });

  it("url db + skip storage: no compose file, no STORAGE_ vars", async () => {
    const target = join(await scratch(), "my-lms");
    const answers = {
      ...defaultAnswers("my-lms"),
      db: { mode: "url" as const, url: "postgres://u:p@db.example.com:5432/lms" },
      storage: { mode: "skip" as const },
    };
    await scaffold(answers, target);
    expect(existsSync(join(target, "docker-compose.yml"))).toBe(false);
    const env = await readFile(join(target, ".env"), "utf8");
    expect(env).toContain("DATABASE_URL=postgres://u:p@db.example.com:5432/lms");
    expect(env).not.toContain("STORAGE_ENDPOINT");
  });

  it("s3 storage: .env carries real credentials, .env.example blanks them", async () => {
    const target = join(await scratch(), "my-lms");
    const answers = {
      ...defaultAnswers("my-lms"),
      storage: {
        mode: "s3" as const,
        endPoint: "s3.amazonaws.com",
        port: 443,
        useSSL: true,
        accessKey: "AKIAREALLOOKINGACCESSKEY",
        secretKey: "wJalrXUtnFEMIrealLookingSecretKeyEXAMPLE",
        region: "us-east-1",
        bucket: "my-lms",
      },
    };
    await scaffold(answers, target);
    const env = await readFile(join(target, ".env"), "utf8");
    const example = await readFile(join(target, ".env.example"), "utf8");
    expect(env).toContain("STORAGE_ACCESS_KEY=AKIAREALLOOKINGACCESSKEY");
    expect(env).toContain("STORAGE_SECRET_KEY=wJalrXUtnFEMIrealLookingSecretKeyEXAMPLE");
    expect(example).toMatch(/^STORAGE_ACCESS_KEY=$/m);
    expect(example).toMatch(/^STORAGE_SECRET_KEY=$/m);
    expect(example).not.toContain("AKIAREALLOOKINGACCESSKEY");
    expect(example).not.toContain("wJalrXUtnFEMIrealLookingSecretKeyEXAMPLE");
  });

  it("writes resolved dependency ranges, defaulting to the latest dist-tag", async () => {
    const target = join(await scratch(), "my-lms");
    await scaffold(defaultAnswers("my-lms"), target, {
      "@headless-lms/cli": "^0.1.0",
      "@headless-lms/server": "^0.1.2",
    });
    const pkg = JSON.parse(await readFile(join(target, "package.json"), "utf8"));
    expect(pkg.dependencies["@headless-lms/cli"]).toBe("^0.1.0");
    expect(pkg.dependencies["@headless-lms/server"]).toBe("^0.1.2");
    expect(pkg.dependencies["@headless-lms/core"]).toBe("latest");
    expect(pkg.dependencies["@headless-lms/adapter-storage-minio"]).toBe("latest");
  });

  it("never scaffolds an unpublished 0.0.0 range", async () => {
    const target = join(await scratch(), "my-lms");
    await scaffold(defaultAnswers("my-lms"), target);
    const pkg = JSON.parse(await readFile(join(target, "package.json"), "utf8"));
    for (const range of Object.values(pkg.dependencies as Record<string, string>)) {
      expect(range).not.toContain("0.0.0");
    }
  });

  it("refuses a non-empty target directory", async () => {
    const target = join(await scratch(), "occupied");
    await mkdir(target, { recursive: true });
    await writeFile(join(target, "keep.txt"), "x");
    await expect(scaffold(defaultAnswers("occupied"), target)).rejects.toThrow(/not empty/);
    expect(existsSync(join(target, "keep.txt"))).toBe(true);
  });
});
