import { describe, expect, it, vi } from "vitest";
import { createDb } from "./client.js";

describe("createDb", () => {
  it("logs a pooled connection that fails while idle instead of crashing the process", async () => {
    const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), child: vi.fn() };
    const db = createDb("postgres://localhost:1/none", logger);
    expect(() =>
      db.$client.emit("error", new Error("terminating connection due to administrator command")),
    ).not.toThrow();
    expect(logger.warn).toHaveBeenCalledWith("database connection lost", {
      error: "terminating connection due to administrator command",
    });
    await db.$client.end();
  });

  it("logs the cause of an AggregateError, whose own message is empty", async () => {
    const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), child: vi.fn() };
    const db = createDb("postgres://localhost:1/none", logger);
    const refused = Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:5432"), {
      code: "ECONNREFUSED",
    });
    expect(() => db.$client.emit("error", new AggregateError([refused]))).not.toThrow();
    expect(logger.warn).toHaveBeenCalledWith("database connection lost", {
      error: "connect ECONNREFUSED 127.0.0.1:5432",
    });
    await db.$client.end();
  });

  it("sizes the pool and its timeouts from the options, and keeps pg's defaults otherwise", async () => {
    const tuned = createDb("postgres://localhost:1/none", undefined, {
      max: 25,
      idleTimeoutMillis: 5_000,
      connectionTimeoutMillis: 2_000,
    });
    expect(tuned.$client.options).toMatchObject({
      max: 25,
      idleTimeoutMillis: 5_000,
      connectionTimeoutMillis: 2_000,
    });
    const plain = createDb("postgres://localhost:1/none");
    expect(plain.$client.options.max).toBe(10);
    await Promise.all([tuned.$client.end(), plain.$client.end()]);
  });

  it("turns off jit on every new connection before handing it out, unless jit is asked for", async () => {
    const off = createDb("postgres://localhost:1/none");
    const on = createDb("postgres://localhost:1/none", undefined, { jit: true });
    const client = { query: vi.fn().mockResolvedValue({}) };
    await off.$client.options.onConnect?.(client as never);
    expect(client.query).toHaveBeenCalledWith("set jit = off");
    expect(on.$client.options.onConnect).toBeUndefined();
    expect(on.$client.options).not.toHaveProperty("jit");
    await Promise.all([off.$client.end(), on.$client.end()]);
  });
});
