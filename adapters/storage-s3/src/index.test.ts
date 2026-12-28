import { generateKeyPairSync, verify } from "node:crypto";
import { inspect } from "node:util";
import { createServer, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CopyObjectCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { PUBLIC_CACHE_CONTROL } from "@headless-lms/core/types";
import { S3StorageAdapter } from "./index.js";

function adapter() {
  return new S3StorageAdapter({
    region: "us-east-1",
    bucket: "lms",
    accessKeyId: "key",
    secretAccessKey: "secret",
    uploadExpirySeconds: 600,
  });
}

describe("S3StorageAdapter", () => {
  it("exposes the upload ticket lifetime", () => {
    expect(adapter().uploadExpirySeconds).toBe(600);
  });

  it("lists every object under a prefix across pages", async () => {
    const send = vi.spyOn(S3Client.prototype, "send").mockImplementation(async (command) => {
      const input = (command as ListObjectsV2Command).input;
      if (!input.ContinuationToken) {
        return {
          Contents: [
            {
              Key: "org/o/uploads/a/x.png",
              Size: 3,
              LastModified: new Date("2026-10-22T10:00:00Z"),
            },
          ],
          IsTruncated: true,
          NextContinuationToken: "next",
        };
      }
      return { Contents: [{ Key: "org/o/uploads/b/y.png", Size: 4 }], IsTruncated: false };
    });

    expect(await adapter().list("org/o/uploads/")).toEqual([
      { key: "org/o/uploads/a/x.png", size: 3, lastModified: "2026-10-22T10:00:00.000Z" },
      { key: "org/o/uploads/b/y.png", size: 4 },
    ]);
    const inputs = send.mock.calls.map(([c]) => (c as ListObjectsV2Command).input);
    expect(inputs).toEqual([
      { Bucket: "lms", Prefix: "org/o/uploads/" },
      { Bucket: "lms", Prefix: "org/o/uploads/", ContinuationToken: "next" },
    ]);
    send.mockRestore();
  });

  it("copies an object with its stored metadata", async () => {
    const send = vi.spyOn(S3Client.prototype, "send").mockResolvedValue({} as never);
    await adapter().copy({ from: "org/o/uploads/a/x.png", to: "org/o/image/a/k/x.png" });
    const command = send.mock.calls[0]?.[0] as CopyObjectCommand;
    expect(command.input).toEqual({
      Bucket: "lms",
      Key: "org/o/image/a/k/x.png",
      CopySource: "lms/org/o/uploads/a/x.png",
    });
    send.mockRestore();
  });

  it("publishes a copy with the source content type and an immutable cache header", async () => {
    const send = vi
      .spyOn(S3Client.prototype, "send")
      .mockImplementation(async () => ({ ContentType: "image/png" }) as never);
    await adapter().publish({ from: "org/o/image/a/x.png", to: "public/o/crs_1/a" });
    const command = send.mock.calls[1]?.[0] as CopyObjectCommand;
    expect(command.input).toEqual({
      Bucket: "lms",
      Key: "public/o/crs_1/a",
      CopySource: "lms/org/o/image/a/x.png",
      MetadataDirective: "REPLACE",
      CacheControl: "public, max-age=31536000, immutable",
      ContentType: "image/png",
    });
    send.mockRestore();
  });

  it("builds public URLs from the configured origin, and refuses without one", () => {
    expect(() => adapter().publicUrl("public/o/crs_1/a")).toThrow(/publicBaseUrl/);
    const cdn = new S3StorageAdapter({
      region: "us-east-1",
      bucket: "lms",
      publicBaseUrl: "https://cdn.example.com",
      uploadExpirySeconds: 600,
    });
    expect(cdn.publicUrl("public/o/crs_1/a")).toBe("https://cdn.example.com/public/o/crs_1/a");
    expect(cloudFront().publicUrl("public/o/crs_1/a")).toBe(
      "https://media.example.com/public/o/crs_1/a",
    );
  });

  it("presigns an upload that carries no checksum, so a browser's PUT of any body is taken", async () => {
    const ticket = await adapter().presignUpload({ key: "org/o/video/a/clip.mp4" });
    const url = new URL(ticket.url);
    expect(url.pathname).toBe("/org/o/video/a/clip.mp4");
    expect([...url.searchParams.keys()].filter((name) => /checksum/i.test(name))).toEqual([]);
    expect(url.searchParams.get("X-Amz-SignedHeaders")).toBe("host");
  });

  it("presigns an S3 link for the given lifetime, cacheable and named when asked", async () => {
    const link = await adapter().presignDownload({
      key: "org/o/document/a/guide.pdf",
      expiresInSeconds: 21600,
    });
    const url = new URL(link);
    expect(url.pathname).toBe("/org/o/document/a/guide.pdf");
    expect(url.searchParams.get("X-Amz-Expires")).toBe("21600");
    expect(url.searchParams.get("response-cache-control")).toBe(PUBLIC_CACHE_CONTROL);
    expect(url.searchParams.has("response-content-disposition")).toBe(false);
    const named = new URL(
      await adapter().presignDownload({
        key: "org/o/document/a/guide.pdf",
        downloadFilename: 'Work"book.pdf',
        expiresInSeconds: 21600,
      }),
    );
    expect(named.searchParams.get("response-content-disposition")).toBe(
      'attachment; filename="Workbook.pdf"',
    );
  });

  it("signs a CloudFront link with a canned policy that ends the lifetime after signing", async () => {
    const before = Math.floor(Date.now() / 1000);
    const link = await cloudFront().presignDownload({
      key: "org/o/video/a/lesson one.mp4",
      downloadFilename: "Lesson.mp4",
      expiresInSeconds: 21600,
    });
    const after = Math.ceil(Date.now() / 1000);
    const url = new URL(link);
    expect(url.origin + url.pathname).toBe(
      "https://media.example.com/org/o/video/a/lesson%20one.mp4",
    );
    expect(url.searchParams.get("response-cache-control")).toBe(PUBLIC_CACHE_CONTROL);
    expect(url.searchParams.get("response-content-disposition")).toBe(
      'attachment; filename="Lesson.mp4"',
    );
    const expires = Number(url.searchParams.get("Expires"));
    expect(expires).toBeGreaterThanOrEqual(before + 21600);
    expect(expires).toBeLessThanOrEqual(after + 21600);
    expect(url.searchParams.get("Key-Pair-Id")).toBe("K2JCJMDEHXQW5F");
    const resource = link.slice(0, link.indexOf("&Expires="));
    const policy = JSON.stringify({
      Statement: [
        { Resource: resource, Condition: { DateLessThan: { "AWS:EpochTime": expires } } },
      ],
    });
    const signature = Buffer.from(
      url.searchParams.get("Signature")!.replace(/-/g, "+").replace(/_/g, "=").replace(/~/g, "/"),
      "base64",
    );
    expect(verify("RSA-SHA1", Buffer.from(policy), KEYS.publicKey, signature)).toBe(true);
  });
});

describe("S3StorageAdapter against a server", () => {
  let server: Server | undefined;

  afterEach(() => {
    vi.restoreAllMocks();
    server?.closeAllConnections();
    server?.close();
  });

  async function serving(listener: RequestListener, requestTimeoutMs?: number) {
    const started = createServer(listener);
    server = started;
    await new Promise<void>((resolve) => started.listen(0, "127.0.0.1", resolve));
    const { port } = started.address() as AddressInfo;
    return new S3StorageAdapter(
      {
        region: "us-east-1",
        bucket: "lms",
        accessKeyId: "AKIDEXAMPLE",
        secretAccessKey: "secret-example",
        endpoint: `http://127.0.0.1:${port}`,
        forcePathStyle: true,
        uploadExpirySeconds: 600,
      },
      undefined,
      { requestTimeoutMs },
    );
  }

  const KEY = "org/o/video/a/hls/index.m3u8";
  const calls: [string, (s3: S3StorageAdapter) => Promise<unknown>][] = [
    ["stat", (s3) => s3.stat(KEY)],
    ["readStart", (s3) => s3.readStart(KEY, 64)],
    ["list", (s3) => s3.list("org/o/video/a/")],
    ["remove", (s3) => s3.remove(KEY)],
  ];

  it.each(calls)("gives %s up when S3 never answers, and names it", async (operation, call) => {
    const s3 = await serving(() => {}, 50);
    const error = await call(s3).then(
      () => undefined,
      (thrown: Error) => thrown,
    );
    expect(error?.message).toBe(`S3 did not answer in 0.05 s: ${operation}`);
    for (const secret of ["AKIDEXAMPLE", "secret-example"]) {
      expect(inspect(error, { depth: 10 })).not.toContain(secret);
    }
  });

  it.each(calls)("gives %s up while the SDK waits to send it again", async (operation, call) => {
    const s3 = await serving((_, response) => {
      response.writeHead(503, { "Retry-After": "2", "Content-Length": "0" }).end();
    }, 100);
    await expect(call(s3)).rejects.toThrow(`S3 did not answer in 0.1 s: ${operation}`);
  });

  it("closes the connections of a stat, a read, a list and a remove at the limit", async () => {
    const received: string[] = [];
    const closedAfter = new Map<string, number>();
    let called = 0;
    const s3 = await serving(({ method, socket }) => {
      received.push(method!);
      socket.once("close", () => closedAfter.set(method!, performance.now() - called));
    }, 3000);
    called = performance.now();
    await Promise.all(
      calls.map(([operation, call]) =>
        expect(call(s3)).rejects.toThrow(`S3 did not answer in 3 s: ${operation}`),
      ),
    );
    expect(received.sort()).toEqual(["DELETE", "GET", "GET", "HEAD"]);
    await vi.waitFor(
      () => expect([...closedAfter.keys()].sort()).toEqual(["DELETE", "GET", "HEAD"]),
      {
        timeout: 5000,
      },
    );
    expect(Math.min(...closedAfter.values())).toBeGreaterThan(2950);
  }, 20_000);

  it("sends nothing more of a remove it gave up", async () => {
    const requests: string[] = [];
    const s3 = await serving((request, response) => {
      requests.push(`${request.method} ${request.url}`);
      response.writeHead(503, { "Retry-After": "4", "Content-Length": "0" }).end();
    }, 3000);
    await expect(s3.remove(KEY)).rejects.toThrow("S3 did not answer in 3 s: remove");
    await new Promise((resolve) => setTimeout(resolve, 3000));
    expect(requests).toEqual([`DELETE /lms/${KEY}?x-id=DeleteObject`]);
  }, 20_000);

  it("gives a list up when a later page never comes", async () => {
    let pages = 0;
    const s3 = await serving((_, response) => {
      pages += 1;
      if (pages === 1) {
        response
          .writeHead(200, { "Content-Type": "application/xml" })
          .end(
            "<ListBucketResult><IsTruncated>true</IsTruncated><NextContinuationToken>next</NextContinuationToken></ListBucketResult>",
          );
      }
    }, 3000);
    await expect(s3.list("org/o/")).rejects.toThrow("S3 did not answer in 3 s: list");
    expect(pages).toBe(2);
  }, 20_000);

  it("gives each page of a list its own limit, so a long list is read whole", async () => {
    let pages = 0;
    const s3 = await serving((_, response) => {
      pages += 1;
      const last = pages === 4;
      setTimeout(() => {
        response
          .writeHead(200, { "Content-Type": "application/xml" })
          .end(
            `<ListBucketResult><Contents><Key>org/o/${pages}</Key><Size>1</Size></Contents><IsTruncated>${!last}</IsTruncated>${last ? "" : `<NextContinuationToken>p${pages}</NextContinuationToken>`}</ListBucketResult>`,
          );
      }, 150);
    }, 400);
    const listed = await s3.list("org/o/");
    expect(listed.map(({ key }) => key)).toEqual(["org/o/1", "org/o/2", "org/o/3", "org/o/4"]);
  }, 20_000);

  it("gives stat, readStart, list and remove ten seconds each, and copies and links no limit", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    vi.spyOn(S3Client.prototype, "send").mockResolvedValue({} as never);
    const s3 = adapter();
    await s3.copy({ from: "a", to: "b" });
    await s3.publish({ from: "a", to: "b" });
    await s3.presignUpload({ key: "a" });
    await s3.presignDownload({ key: "a", expiresInSeconds: 60 });
    expect(timeout).not.toHaveBeenCalled();
    for (const [, call] of calls) {
      await call(s3);
    }
    expect(timeout.mock.calls).toEqual([[10_000], [10_000], [10_000], [10_000]]);
  });

  it("lets a copy take longer than the limit", async () => {
    const s3 = await serving((_, response) => {
      setTimeout(() => {
        response
          .writeHead(200, { "Content-Type": "application/xml" })
          .end("<CopyObjectResult><ETag>x</ETag></CopyObjectResult>");
      }, 150);
    }, 50);
    await expect(s3.copy({ from: "a", to: "b" })).resolves.toBeUndefined();
  });

  it("stat describes an object that is there", async () => {
    const requests: string[] = [];
    const s3 = await serving((request, response) => {
      requests.push(`${request.method} ${request.url}`);
      response
        .writeHead(200, {
          "Content-Length": "42",
          "Content-Type": "video/mp4",
          "Last-Modified": "Thu, 22 Oct 2026 10:00:00 GMT",
        })
        .end();
    });
    expect(await s3.stat(KEY)).toEqual({
      key: KEY,
      size: 42,
      contentType: "video/mp4",
      lastModified: "2026-10-22T10:00:00.000Z",
    });
    expect(requests).toEqual([`HEAD /lms/${KEY}`]);
  });

  it("readStart asks for the first bytes and answers them", async () => {
    const ranges: (string | undefined)[] = [];
    const s3 = await serving((request, response) => {
      ranges.push(request.headers.range);
      response
        .writeHead(206, { "Content-Length": "4", "Content-Range": "bytes 0-3/4" })
        .end(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    });
    expect(await s3.readStart(KEY, 64)).toEqual(new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
    expect(ranges).toEqual(["bytes=0-63"]);
  });

  it("readStart answers no bytes for an empty object", async () => {
    const s3 = await serving((_, response) => {
      response
        .writeHead(416, { "Content-Type": "application/xml" })
        .end("<Error><Code>InvalidRange</Code></Error>");
    });
    expect(await s3.readStart(KEY, 64)).toEqual(new Uint8Array());
  });

  it("readStart throws when S3 refuses the read", async () => {
    const s3 = await serving((_, response) => {
      response.writeHead(403).end();
    });
    await expect(s3.readStart(KEY, 64)).rejects.toMatchObject({
      $metadata: { httpStatusCode: 403 },
    });
  });

  it("stat answers null for an object that is not there", async () => {
    const s3 = await serving((_, response) => {
      response.writeHead(404).end();
    });
    expect(await s3.stat(KEY)).toBeNull();
  });

  it("stat throws when S3 refuses to say whether the object is there", async () => {
    const s3 = await serving((_, response) => {
      response.writeHead(403).end();
    });
    await expect(s3.stat(KEY)).rejects.toMatchObject({ $metadata: { httpStatusCode: 403 } });
  });
});

const KEYS = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});

function cloudFront() {
  return new S3StorageAdapter({
    region: "us-east-1",
    bucket: "lms",
    accessKeyId: "key",
    secretAccessKey: "secret",
    cloudFront: {
      url: "https://media.example.com/",
      keyPairId: "K2JCJMDEHXQW5F",
      privateKey: KEYS.privateKey,
    },
    uploadExpirySeconds: 600,
  });
}
