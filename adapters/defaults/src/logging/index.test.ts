import { describe, it, expect } from "vitest";
import { createRootLogger } from "./index.js";
import { requestLogContext } from "./request-context.js";

/** Collect pino's JSON output lines synchronously. */
function collector() {
  const chunks: string[] = [];
  return {
    stream: { write: (chunk: string) => void chunks.push(chunk) },
    lines: () =>
      chunks
        .join("")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Record<string, unknown>),
  };
}

describe("createRootLogger / PinoLogger", () => {
  it("writes structured JSON with the message and meta", () => {
    const out = collector();
    const { logger } = createRootLogger("info", out.stream);
    logger.info("course created", { courseId: "c1" });
    const [line] = out.lines();
    expect(line?.msg).toBe("course created");
    expect(line?.courseId).toBe("c1");
  });

  it("filters below the configured level", () => {
    const out = collector();
    const { logger } = createRootLogger("warn", out.stream);
    logger.debug("nope");
    logger.info("nope");
    logger.warn("yep");
    logger.error("yep");
    expect(out.lines().map((l) => l.msg)).toEqual(["yep", "yep"]);
  });

  it("child bindings appear on every entry from the child", () => {
    const out = collector();
    const { logger } = createRootLogger("debug", out.stream);
    logger.child({ name: "content" }).debug("x");
    expect(out.lines()[0]?.name).toBe("content");
  });

  it("writes a request field once when a child logger is bound to it too", () => {
    const chunks: string[] = [];
    const { instance } = createRootLogger("info", {
      write: (chunk: string) => void chunks.push(chunk),
    });
    requestLogContext.run({ reqId: "req-1", orgId: "org_1" }, () => {
      instance.child({ reqId: "req-1" }).info("refused");
      instance.info("plain");
    });
    expect(chunks[0]?.match(/"reqId"/g)).toHaveLength(1);
    expect(JSON.parse(chunks[0]!)).toMatchObject({ reqId: "req-1", orgId: "org_1" });
    expect(JSON.parse(chunks[1]!)).toMatchObject({ reqId: "req-1", orgId: "org_1" });
  });

  it("serializes Error under the err key", () => {
    const out = collector();
    const { logger } = createRootLogger("info", out.stream);
    logger.error("boom", { err: new Error("kapow") });
    const err = out.lines()[0]?.err as { type: string; message: string; stack?: string };
    expect(err.message).toBe("kapow");
    expect(err.stack).toContain("kapow");
  });

  it("logs a request by its route pattern, never the raw path", () => {
    const out = collector();
    const { instance } = createRootLogger("info", out.stream);
    instance.info(
      {
        req: {
          method: "GET",
          url: "/api/organizations/invites/secret-token?x=1",
          ip: "127.0.0.1",
          routeOptions: { url: "/api/organizations/invites/:token" },
        },
      },
      "incoming request",
    );
    const [line] = out.lines();
    expect(JSON.stringify(line)).not.toContain("secret-token");
    expect(line?.req).toEqual({
      method: "GET",
      route: "/api/organizations/invites/:token",
      remoteAddress: "127.0.0.1",
    });
  });

  it("clips a refusal field written on the pino instance Fastify uses", () => {
    const out = collector();
    const { instance } = createRootLogger("info", out.stream);
    const huge = "x".repeat(200_000);
    instance.child({ reqId: "req-1" }).info(
      {
        status: 400,
        error: "validation",
        message: huge,
        issues: [{ path: "body.name", message: huge }],
      },
      "POST /api/integrations refused",
    );
    const [line] = out.lines();
    const text = JSON.stringify(line);
    expect(text).not.toContain("x".repeat(300));
    expect(text.length).toBeLessThan(2000);
    expect(line?.msg).toBe("POST /api/integrations refused");
    expect(String(line?.message).length).toBeLessThanOrEqual(256);
    const issues = line?.issues as { message: string }[];
    expect(issues[0]?.message.length).toBeLessThanOrEqual(256);
    expect(line?.message).toBe(`${"x".repeat(255)}…`);
  });

  it("truncates a logged string past 256 characters", () => {
    const out = collector();
    const { logger } = createRootLogger("info", out.stream);
    logger.info("saved", { name: "n".repeat(200_000) });
    const line = JSON.stringify(out.lines()[0]);
    expect(line.length).toBeLessThan(1000);
    expect(line).not.toContain("n".repeat(300));
    expect(out.lines()[0]?.name).toBe(`${"n".repeat(255)}…`);
  });

  it("logs dates, maps, sets, URLs and buffers by value, not as empty objects", () => {
    const out = collector();
    const { logger } = createRootLogger("info", out.stream);
    logger.info("shapes", {
      at: new Date("2026-12-15T05:00:00.000Z"),
      counts: new Map([["a", 1]]),
      ids: new Set(["x", "y"]),
      url: new URL("https://example.com/path"),
      body: Buffer.alloc(4096, 1),
    });
    const line = out.lines()[0];
    expect(line).toMatchObject({
      at: "2026-12-15T05:00:00.000Z",
      counts: { a: 1 },
      ids: ["x", "y"],
      url: "https://example.com/path",
      body: "[4096 bytes]",
    });
    expect(JSON.stringify(line).length).toBeLessThan(1000);
  });

  it("redacts credentials in logged meta, headers and better-auth details", () => {
    const out = collector();
    const { logger } = createRootLogger("info", out.stream);
    logger.info("auth", {
      token: "secret-token",
      headers: { authorization: "Bearer secret-bearer", cookie: "session=secret-cookie" },
      details: [{ password: "secret-password", headers: { cookie: "session=secret-detail" } }],
      user: {
        token: "secret-nested",
        accessToken: "secret-access",
        refreshToken: "secret-refresh",
      },
      request: {
        headers: {
          "x-api-key": "secret-key",
          Authorization: "Bearer secret-capital",
          "set-cookie": "session=secret-set",
        },
      },
      provider: { clientSecret: "secret-client", idToken: "secret-id" },
      keep: "visible",
    });
    const line = JSON.stringify(out.lines()[0]);
    expect(line).not.toContain("secret-");
    expect(out.lines()[0]?.token).toBe("[redacted]");
    expect(out.lines()[0]?.keep).toBe("visible");
  });

  it("omits HTTP client transport fields from a serialized error", () => {
    const out = collector();
    const { logger } = createRootLogger("error", out.stream);
    const err = new Error("request failed") as Error & {
      code: string;
      config: { headers: { Authorization: string } };
      request: { _header: string };
      response: { status: number; headers: { "set-cookie": string } };
      cause: {
        config: { headers: { Authorization: string } };
        request: { _header: string };
        response: { headers: { "set-cookie": string } };
      };
    };
    err.code = "ECONNRESET";
    err.config = { headers: { Authorization: "Bearer super-secret-token" } };
    err.request = { _header: "Authorization: Bearer super-secret-token" };
    err.response = { status: 401, headers: { "set-cookie": "session=super-secret-cookie" } };
    err.cause = {
      config: { headers: { Authorization: "Bearer super-secret-token" } },
      request: { _header: "Authorization: Bearer super-secret-token" },
      response: { headers: { "set-cookie": "session=super-secret-cookie" } },
    };
    logger.error("upstream failed", { err });
    const line = JSON.stringify(out.lines()[0]);
    expect(line).not.toContain("super-secret-token");
    expect(line).not.toContain("super-secret-cookie");
    expect(line).not.toContain("set-cookie");
    expect(out.lines()[0]?.err).toMatchObject({
      message: "request failed",
      code: "ECONNRESET",
      status: 401,
    });
  });

  it("records method and route on a completed request", () => {
    const out = collector();
    const { instance } = createRootLogger("info", out.stream);
    instance.info(
      {
        res: {
          statusCode: 204,
          request: { method: "DELETE", routeOptions: { url: "/api/modules/:moduleId" } },
        },
        responseTime: 3,
      },
      "request completed",
    );
    expect(out.lines()[0]).toMatchObject({
      msg: "request completed",
      res: { statusCode: 204, method: "DELETE", route: "/api/modules/:moduleId" },
      responseTime: 3,
    });
  });
});
