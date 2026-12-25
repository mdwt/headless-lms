import { beforeEach, describe, expect, it, vi } from "vitest";
import { type PendingJob, Timer } from "./job-timer.js";

class FakeStorage {
  values = new Map<string, unknown>();
  alarm: number | undefined;
  async get<T>(key: string) {
    return this.values.get(key) as T | undefined;
  }
  async put<T>(key: string, value: T) {
    this.values.set(key, value);
  }
  async delete(key: string) {
    return this.values.delete(key);
  }
  async deleteAll() {
    this.values.clear();
  }
  async setAlarm(at: number) {
    this.alarm = at;
  }
  async deleteAlarm() {
    this.alarm = undefined;
  }
}

let now: number;
let storage: FakeStorage;
let started: PendingJob[];
let statuses: Map<string, string>;
let start: (pending: PendingJob) => Promise<void>;
let timer: Timer;

beforeEach(() => {
  now = 1_000_000;
  storage = new FakeStorage();
  started = [];
  statuses = new Map();
  start = async (pending) => {
    started.push(pending);
    statuses.set(pending.instanceId, "running");
  };
  let ids = 0;
  timer = new Timer(
    storage,
    { start: (pending) => start(pending), status: async (id) => statuses.get(id) ?? "unknown" },
    () => now,
    () => `id_${++ids}`,
  );
});

describe("Timer", () => {
  it("starts the job at its time and keeps nothing once it has finished", async () => {
    await timer.schedule("job", "key", now + 5_000, { a: 1 });
    expect(storage.alarm).toBe(now + 5_000);

    await timer.alarm();
    expect(started).toEqual([]);

    now += 5_000;
    await timer.alarm();
    expect(started).toMatchObject([{ job: "job", key: "key", payload: { a: 1 } }]);

    await timer.finished("id_1");
    expect(storage.values.size).toBe(0);
    expect(storage.alarm).toBeUndefined();
  });

  it("moves a job that is scheduled again", async () => {
    await timer.schedule("job", "key", now + 5_000, 1);
    await timer.schedule("job", "key", now + 9_000, 2);
    now += 9_000;
    await timer.alarm();
    expect(started.map(({ payload }) => payload)).toEqual([2]);
  });

  it("drops a cancelled job", async () => {
    await timer.schedule("job", "key", now, null);
    await timer.cancel();
    expect(storage.alarm).toBeUndefined();
    await timer.alarm();
    expect(started).toEqual([]);
  });

  it("holds a second firing of the key until the first has finished", async () => {
    await timer.schedule("job", "key", now, 1);
    await timer.alarm();
    await timer.schedule("job", "key", now, 2);
    await timer.alarm();
    expect(started).toHaveLength(1);

    await timer.finished("id_1");
    expect(storage.alarm).toBe(now);
    await timer.alarm();
    expect(started.map(({ payload }) => payload)).toEqual([1, 2]);
  });

  it("lets the key go when the running instance ended without saying so", async () => {
    await timer.schedule("job", "key", now, 1);
    await timer.alarm();
    await timer.schedule("job", "key", now, 2);
    statuses.set("id_1", "terminated");
    await timer.alarm();
    expect(started.map(({ payload }) => payload)).toEqual([1, 2]);
  });

  it("tries again with the same instance id when the job could not be started", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const working = start;
    start = async () => {
      throw new Error("workflows down");
    };
    await timer.schedule("job", "key", now, 1);
    await timer.alarm();
    expect(storage.alarm).toBe(now + 30_000);

    start = working;
    now += 30_000;
    await timer.alarm();
    expect(started.map(({ instanceId }) => instanceId)).toEqual(["id_1"]);
  });

  it("keeps a job scheduled while the previous one was being started", async () => {
    const working = start;
    start = async (pending) => {
      await working(pending);
      start = working;
      await timer.schedule("job", "key", now + 1_000, 2);
    };
    await timer.schedule("job", "key", now, 1);
    await timer.alarm();
    await timer.finished("id_1");
    now += 1_000;
    await timer.alarm();
    expect(started.map(({ payload }) => payload)).toEqual([1, 2]);
  });
});
