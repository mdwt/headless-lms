import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiUnavailableError, callApi } from "./api.js";

const env = { API_URL: "https://api.example.com", WORKFLOWS_SECRET: "secret" };
const call = { type: "due", at: "2026-12-25T10:00:00.000Z" } as const;

function answering(respond: () => Response | Promise<Response>) {
  const fetcher = vi.fn(async (_request: Request) => respond());
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("callApi", () => {
  it("posts the call with the secret and reads an answer behind keep-alive spaces", async () => {
    const fetcher = answering(
      () => new Response('   {"ok":true,"result":{"jobs":[],"schedules":[]}}'),
    );

    await expect(callApi(env, call)).resolves.toEqual({
      ok: true,
      result: { jobs: [], schedules: [] },
    });
    const request = fetcher.mock.calls[0]![0];
    expect(request.url).toBe("https://api.example.com/api/automation-engine/callbacks");
    expect(request.headers.get("authorization")).toBe("Bearer secret");
    await expect(request.json()).resolves.toEqual(call);
  });

  it("goes through the API service binding when there is one", async () => {
    const outside = answering(() => new Response("{}"));
    const bound = vi.fn(async () => new Response('{"ok":true,"result":null}'));

    await callApi({ ...env, API: { fetch: bound as unknown as typeof fetch } }, call);

    expect(bound).toHaveBeenCalledTimes(1);
    expect(outside).not.toHaveBeenCalled();
  });

  it("throws when the API did not take the call, so the step waits for it", async () => {
    for (const status of [401, 404, 502, 503]) {
      answering(() => new Response("", { status }));
      await expect(callApi(env, call)).rejects.toBeInstanceOf(ApiUnavailableError);
    }
    answering(() => Promise.reject(new Error("connection refused")));
    await expect(callApi(env, call)).rejects.toBeInstanceOf(ApiUnavailableError);
  });

  it("counts a call the API took and never answered as a failed attempt", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const respond of [
      () => new Response("  "),
      () => new Response("", { status: 504 }),
      () => new Response("", { status: 524 }),
    ]) {
      answering(respond);
      await expect(callApi(env, call)).resolves.toEqual({
        ok: false,
        error: "The API's answer was lost",
      });
    }
  });
});
