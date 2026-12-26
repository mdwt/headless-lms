import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import type { DomainEvent } from "@headless-lms/core/shared/ports";
import type { NewAutomationRun, NewNotification } from "@headless-lms/core/automations";
import { genId } from "@headless-lms/core/shared/id";
import { runMigrations } from "../migrate.js";
import { DrizzleUnitOfWork } from "../unit-of-work.js";
import { DrizzleAutomationsRepository } from "./automations.js";

const url = process.env.TEST_DATABASE_URL;

function event(over: Partial<DomainEvent> = {}): DomainEvent {
  return {
    type: "message.sent",
    id: genId("event"),
    orgId: "org",
    version: 1,
    occurredAt: "2026-11-28T08:00:00.000Z",
    data: { chatId: "cht_1" },
    ...over,
  } as DomainEvent;
}

describe.skipIf(!url)("DrizzleAutomationsRepository on Postgres", () => {
  let pool: pg.Pool;
  let repo: DrizzleAutomationsRepository;
  const org = genId("organization");
  const other = genId("organization");
  const sarah = { user: genId("user"), orgUser: genId("orgUser") };
  const james = { user: genId("user"), orgUser: genId("orgUser") };

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url });
    repo = new DrizzleAutomationsRepository(drizzle(pool));
    for (const person of [sarah, james]) {
      await pool.query("insert into users (id, external_id, email) values ($1, $2, $3)", [
        person.user,
        `ba_${person.user}`,
        `${person.user}@test`,
      ]);
    }
    for (const [id, name] of [
      [org, "Makers Club"],
      [other, "Other Club"],
    ] as const) {
      await pool.query(
        "insert into organizations (id, external_id, name, slug, created_by) values ($1, $2, $3, $1, $4)",
        [id, `ba_${id}`, name, sarah.user],
      );
    }
    await pool.query(
      "insert into org_users (org_id, id, user_id, status) values ($1, $2, $3, 'active'), ($1, $4, $5, 'active'), ($6, $7, $3, 'active')",
      [org, sarah.orgUser, sarah.user, james.orgUser, james.user, other, genId("orgUser")],
    );
  });

  afterAll(async () => {
    await pool?.end();
  });

  const workflow = (triggers: string[]) => ({
    kind: "workflow" as const,
    name: "Welcome",
    description: "Says hello",
    triggers,
    actions: [{ type: "sendEmail" as const, input: { template: "accessGranted" } }],
    filter: null,
  });

  const run = (automationId: string, over: Partial<NewAutomationRun> = {}): NewAutomationRun => {
    const now = new Date();
    return {
      orgId: org,
      automationId,
      trigger: "message.sent",
      event: event({ orgId: org }),
      status: "running",
      actionResults: [],
      startedAt: now,
      finishedAt: null,
      createdAt: now,
      updatedAt: now,
      ...over,
    };
  };

  const notification = (over: Partial<NewNotification> = {}): NewNotification => ({
    id: genId("notification"),
    userId: sarah.user,
    sourceEventId: genId("event"),
    type: "mention",
    scope: "org",
    reasons: ["mentioned"],
    matchedReason: "mentioned",
    category: "mentions",
    communityId: null,
    spaceId: null,
    actorId: james.orgUser,
    subject: { type: "post", id: "pst_1" },
    parent: null,
    display: { authorName: "James" },
    inApp: true,
    createdAt: new Date(),
    ...over,
  });

  it("keeps automations to their org and finds them by trigger and schedule", async () => {
    const created = await repo.insert(org, workflow(["entitlement.created", "schedule:0 9 * * *"]));
    expect(created).toMatchObject({ orgId: org, kind: "workflow", enabled: true });
    await expect(repo.findById(other, created.id)).resolves.toBeNull();
    await expect(repo.listByTrigger(org, "entitlement.created")).resolves.toEqual([created]);
    await expect(repo.listByTrigger(other, "entitlement.created")).resolves.toEqual([]);
    expect(await repo.listSchedules()).toContainEqual({
      orgId: org,
      automationId: created.id,
      cron: "0 9 * * *",
    });

    const disabled = await repo.update(org, created.id, { enabled: false });
    expect(disabled?.enabled).toBe(false);
    expect((await repo.listSchedules()).map((row) => row.automationId)).not.toContain(created.id);
    await expect(repo.update(other, created.id, { enabled: true })).resolves.toBeNull();

    await expect(repo.delete(org, created.id)).resolves.toMatchObject({ id: created.id });
    await expect(repo.findById(org, created.id)).resolves.toBeNull();
  });

  it("opens a run once per event, restarts only a finished run and records its outcome", async () => {
    const automation = await repo.insert(org, workflow(["message.sent"]));
    const first = run(automation.id);
    const opened = await repo.insertRun(org, first);
    expect(opened).toMatchObject({ automationId: automation.id, status: "running" });
    expect(opened?.eventId).toBe(first.event.id);
    await expect(repo.insertRun(org, first)).resolves.toBeNull();

    await expect(repo.restartRun(org, opened!.id, new Date())).resolves.toBeNull();
    const finishedAt = new Date();
    const finished = await repo.recordRunOutcome(org, opened!.id, {
      status: "failed",
      actionResults: [{ index: 0, type: "sendEmail", status: "failed" as const, error: "down" }],
      finishedAt,
    });
    expect(finished).toMatchObject({ status: "failed", finishedAt });
    await expect(repo.findRunById(other, opened!.id)).resolves.toBeNull();

    const restarted = await repo.restartRun(org, opened!.id, new Date());
    expect(restarted).toMatchObject({ status: "running", actionResults: [], finishedAt: null });
  });

  it("answers the recent recipients of completed runs for one chat", async () => {
    const automation = await repo.insert(org, workflow(["message.sent"]));
    const since = new Date(Date.now() - 60_000);
    const results = (recipients: string[]) => [
      { index: 0, type: "sendEmail", status: "completed" as const, recipients },
    ];
    await repo.insertRun(
      org,
      run(automation.id, {
        status: "completed",
        actionResults: results(["ou_a", "ou_b"]),
        finishedAt: new Date(),
      }),
    );
    await repo.insertRun(
      org,
      run(automation.id, {
        status: "completed",
        actionResults: results(["ou_b", "ou_c"]),
        finishedAt: new Date(),
      }),
    );
    await repo.insertRun(
      org,
      run(automation.id, {
        status: "failed",
        actionResults: results(["ou_failed"]),
        finishedAt: new Date(),
      }),
    );
    await repo.insertRun(
      org,
      run(automation.id, {
        event: event({ orgId: org, data: { chatId: "cht_other" } }),
        status: "completed",
        actionResults: results(["ou_elsewhere"]),
        finishedAt: new Date(),
      }),
    );
    await repo.insertRun(
      org,
      run(automation.id, {
        status: "completed",
        actionResults: results(["ou_old"]),
        finishedAt: new Date(since.getTime() - 60_000),
      }),
    );
    expect((await repo.recentRecipients(org, automation.id, "cht_1", since)).sort()).toEqual([
      "ou_a",
      "ou_b",
      "ou_c",
    ]);
  });

  it("stores a notification once with its deliveries and settles each delivery once", async () => {
    const stored = notification();
    const deliveries = [
      { id: genId("notificationDelivery"), notificationId: stored.id, channel: "email" },
      { id: genId("notificationDelivery"), notificationId: stored.id, channel: "push" },
    ];
    await repo.insertNotifications(org, [stored], deliveries);
    await repo.insertNotifications(org, [{ ...stored, id: genId("notification") }], []);
    const pending = await repo.pendingDeliveriesForEvent(org, stored.sourceEventId!);
    expect(pending.map((row) => row.id).sort()).toEqual(deliveries.map((row) => row.id).sort());
    await expect(repo.pendingDeliveriesForEvent(other, stored.sourceEventId!)).resolves.toEqual([]);

    const [email, push] = deliveries;
    await repo.recordDeliveryError(org, email!.id, "smtp 451");
    await repo.markDeliverySent(org, email!.id, new Date());
    await repo.markDeliveryFailed(org, email!.id, "too late");
    await repo.markDeliveryFailed(org, push!.id, "no device");
    await repo.markDeliverySent(org, push!.id, new Date());

    const sent = await repo.findDelivery(org, email!.id);
    expect(sent?.delivery).toMatchObject({ status: "sent", lastError: "smtp 451" });
    expect(sent?.notification).toMatchObject({ id: stored.id, userId: sarah.user });
    expect((await repo.findDelivery(org, push!.id))?.delivery).toMatchObject({
      status: "failed",
      lastError: "no device",
      sentAt: null,
    });
    await expect(repo.findDelivery(other, email!.id)).resolves.toBeNull();
    await expect(repo.pendingDeliveriesForEvent(org, stored.sourceEventId!)).resolves.toEqual([]);
  });

  it("claims a pending delivery once, then lets the status write finish from sending", async () => {
    const stored = notification();
    const delivery = {
      id: genId("notificationDelivery"),
      notificationId: stored.id,
      channel: "email",
    };
    await repo.insertNotifications(org, [stored], [delivery]);
    await expect(repo.claimDelivery(org, delivery.id)).resolves.toBe(true);
    await expect(repo.claimDelivery(org, delivery.id)).resolves.toBe(false);
    expect((await repo.findDelivery(org, delivery.id))?.delivery.status).toBe("sending");
    await expect(repo.pendingDeliveriesForEvent(org, stored.sourceEventId!)).resolves.toEqual([]);
    await repo.markDeliverySent(org, delivery.id, new Date());
    expect((await repo.findDelivery(org, delivery.id))?.delivery.status).toBe("sent");
    await expect(repo.claimDelivery(org, delivery.id)).resolves.toBe(false);
  });

  it("answers which users have a notification of a type about a subject, before a time", async () => {
    const subject = { type: "course" as const, id: genId("course") };
    const told = (over: Partial<NewNotification>) =>
      notification({ type: "access.granted", subject, inApp: false, ...over });
    await repo.insertNotifications(
      org,
      [
        told({ userId: sarah.user, createdAt: new Date("2026-11-01T00:00:00Z") }),
        told({ userId: james.user, createdAt: new Date("2026-11-03T00:00:00Z") }),
      ],
      [],
    );
    const filter = {
      userIds: [sarah.user, james.user],
      types: ["access.granted", "community.welcome"],
      subjectIds: [subject.id],
    };

    expect((await repo.usersNotified(org, filter)).sort()).toEqual([...filter.userIds].sort());
    await expect(
      repo.usersNotified(org, { ...filter, before: new Date("2026-11-02T00:00:00Z") }),
    ).resolves.toEqual([sarah.user]);
    await expect(repo.usersNotified(org, { ...filter, userIds: [james.user] })).resolves.toEqual([
      james.user,
    ]);
    await expect(repo.usersNotified(org, { ...filter, types: ["mention"] })).resolves.toEqual([]);
    await expect(repo.usersNotified(org, { ...filter, subjectIds: [] })).resolves.toEqual([]);
    await expect(repo.usersNotified(other, filter)).resolves.toEqual([]);
  });

  it("marks only the person's in-app notifications read, keeping the first read time", async () => {
    const own = [
      notification({ userId: james.user, createdAt: new Date("2026-11-01T00:00:00Z") }),
      notification({
        userId: james.user,
        category: "new_posts",
        createdAt: new Date("2026-11-02T00:00:00Z"),
      }),
      notification({ userId: james.user, inApp: false }),
    ];
    const sarahs = notification({ userId: sarah.user });
    await repo.insertNotifications(org, [...own, sarahs], []);
    const readAt = async (id: string) =>
      (
        await pool.query<{ read_at: Date | null }>(
          "select read_at from notifications where org_id = $1 and id = $2",
          [org, id],
        )
      ).rows[0]?.read_at ?? null;

    const first = new Date("2026-11-03T00:00:00Z");
    await expect(repo.markRead(org, james.user, own[0]!.id, first)).resolves.toBe(true);
    await expect(
      repo.markRead(org, james.user, own[0]!.id, new Date("2026-11-04T00:00:00Z")),
    ).resolves.toBe(true);
    expect(await readAt(own[0]!.id)).toEqual(first);
    await expect(repo.markRead(org, sarah.user, own[1]!.id, first)).resolves.toBe(false);
    await expect(repo.markRead(org, james.user, own[2]!.id, first)).resolves.toBe(false);

    await expect(
      repo.markAllRead(org, james.user, { category: ["new_posts"] }, first),
    ).resolves.toBe(1);
    expect(await readAt(own[1]!.id)).toEqual(first);
    expect(await readAt(own[2]!.id)).toBeNull();
    expect(await readAt(sarahs.id)).toBeNull();
  });

  it("lists and marks the person's unread notifications about one thing", async () => {
    const chat = { type: "chat" as const, id: genId("chat") };
    const [early, read, later] = [genId("message"), genId("message"), genId("message")];
    const message = (id: string, over: Partial<NewNotification> = {}) =>
      notification({
        userId: james.user,
        type: "message.sent",
        scope: "chat",
        category: "messages",
        reasons: ["participant"],
        matchedReason: "participant",
        subject: { type: "message", id },
        parent: chat,
        ...over,
      });
    const messages = [
      message(early),
      message(read),
      message(later),
      message(early, { userId: sarah.user }),
      message(early, { parent: { type: "chat", id: genId("chat") } }),
    ];
    const request = notification({
      userId: james.user,
      type: "chat.request",
      scope: "chat",
      category: "messages",
      subject: chat,
    });
    await repo.insertNotifications(org, [...messages, request], []);
    const unread = async () =>
      (
        await pool.query<{ id: string }>(
          "select id from notifications where org_id = $1 and read_at is null and id = any($2)",
          [org, [...messages, request].map((row) => row.id)],
        )
      ).rows.map((row) => row.id);
    const at = new Date("2026-11-03T00:00:00Z");
    const about = { type: "message.sent", parent: chat };

    expect((await repo.unreadSubjectIds(org, james.user, about)).sort()).toEqual(
      [early, read, later].sort(),
    );
    await expect(
      repo.markReadAbout(org, james.user, { ...about, subjectIds: [early, read] }, at),
    ).resolves.toBe(2);
    expect((await unread()).sort()).toEqual(
      [messages[2]!.id, messages[3]!.id, messages[4]!.id, request.id].sort(),
    );
    await expect(repo.unreadSubjectIds(org, james.user, about)).resolves.toEqual([later]);
    await expect(
      repo.markReadAbout(org, james.user, { ...about, subjectIds: [] }, at),
    ).resolves.toBe(0);
    await expect(
      repo.markReadAbout(org, james.user, { type: "chat.request", subject: chat }, at),
    ).resolves.toBe(1);
    await expect(
      repo.markReadAbout(org, james.user, { type: "chat.request", subject: chat }, at),
    ).resolves.toBe(0);
    await expect(repo.markReadAbout(other, james.user, about, at)).resolves.toBe(0);
  });

  it("writes runs and automations in one transaction when bound to it", async () => {
    const uow = new DrizzleUnitOfWork(drizzle(pool), (tx) => ({
      automations: new DrizzleAutomationsRepository(tx),
    }));
    let automationId = "";
    await expect(
      uow.run(async ({ automations }) => {
        const automation = await automations.insert(org, workflow(["message.sent"]));
        automationId = automation.id;
        await automations.insertRun(org, run(automation.id));
        throw new Error("roll back");
      }),
    ).rejects.toThrow("roll back");
    await expect(repo.findById(org, automationId)).resolves.toBeNull();
    const runs = await pool.query(
      "select 1 from automation_runs where org_id = $1 and automation_id = $2",
      [org, automationId],
    );
    expect(runs.rowCount).toBe(0);
  });
});
