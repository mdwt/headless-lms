import type { JsonValue } from "@headless-lms/core/types";

const RETRY_MS = 30_000;
const CHECK_MS = 60 * 60_000;

const ACTIVE = new Set([
  "queued",
  "running",
  "paused",
  "waiting",
  "waitingForPause",
  "rollingBack",
]);

export interface PendingJob {
  job: string;
  key: string;
  payload: JsonValue;
  runAt: number;
  instanceId: string;
}

export interface TimerStorage {
  get<T>(key: string): Promise<T | undefined>;
  put<T>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<boolean>;
  deleteAll(): Promise<void>;
  setAlarm(at: number): Promise<void>;
  deleteAlarm(): Promise<void>;
}

export interface JobStarter {
  start(pending: PendingJob): Promise<void>;
  status(instanceId: string): Promise<string>;
}

export class Timer {
  constructor(
    private readonly storage: TimerStorage,
    private readonly starter: JobStarter,
    private readonly now: () => number = Date.now,
    private readonly newId: () => string = () => crypto.randomUUID(),
  ) {}

  async schedule(job: string, key: string, runAt: number, payload: JsonValue): Promise<void> {
    const pending: PendingJob = { job, key, payload, runAt, instanceId: this.newId() };
    await this.storage.put("pending", pending);
    await this.storage.setAlarm(runAt);
  }

  async cancel(): Promise<void> {
    await this.storage.delete("pending");
    await this.settle();
  }

  async finished(instanceId: string): Promise<void> {
    if ((await this.storage.get<string>("running")) === instanceId) {
      await this.storage.delete("running");
      await this.settle();
    }
  }

  async alarm(): Promise<void> {
    try {
      await this.fire();
      await this.settle();
    } catch (err) {
      console.error("job timer not fired", err);
      await this.storage.setAlarm(this.now() + RETRY_MS);
    }
  }

  private async fire(): Promise<void> {
    const running = await this.storage.get<string>("running");
    const pending = await this.storage.get<PendingJob>("pending");
    if (running && running !== pending?.instanceId) {
      if (ACTIVE.has(await this.starter.status(running))) {
        return;
      }
      if ((await this.storage.get<string>("running")) === running) {
        await this.storage.delete("running");
      }
    }
    if (!pending || pending.runAt > this.now()) {
      return;
    }
    const current = await this.storage.get<PendingJob>("pending");
    if (current?.instanceId !== pending.instanceId) {
      return;
    }
    await this.storage.put("running", pending.instanceId);
    await this.starter.start(pending);
    const latest = await this.storage.get<PendingJob>("pending");
    if (latest?.instanceId === pending.instanceId) {
      await this.storage.delete("pending");
    }
  }

  private async settle(): Promise<void> {
    const running = await this.storage.get<string>("running");
    const pending = await this.storage.get<PendingJob>("pending");
    if (running) {
      await this.storage.setAlarm(this.now() + CHECK_MS);
      return;
    }
    if (pending) {
      await this.storage.setAlarm(pending.runAt);
      return;
    }
    await this.storage.deleteAlarm();
    await this.storage.deleteAll();
  }
}
