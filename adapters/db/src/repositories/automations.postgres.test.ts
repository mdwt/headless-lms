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
        "insert into organizations (id, external_id, name, slug, owner_id) values ($1, $2, $3, $1, $4)",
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

  it("pages, filters and sorts an automation's runs", async () => {
    const automation = await repo.insert(org, workflow(["message.sent"]));
    const base = Date.parse("2026-11-01T00:00:00.000Z");
    for (let i = 0; i < 5; i++) {
      await repo.insertRun(
        org,
        run(automation.id, {
          status: i % 2 === 0 ? "completed" : "failed",
          startedAt: new Date(base + i * 60_000),
          finishedAt: new Date(base + i * 60_000 + 1_000),
        }),
      );
    }
    const page = await repo.listRuns(org, automation.id, { page: 1, pageSize: 2 });
    expect(page.total).toBe(5);
    expect(page.rows.map((row) => row.startedAt.getTime())).toEqual([
      base + 4 * 60_000,
      base + 3 * 60_000,
    ]);
    const completed = await repo.listRuns(org, automation.id, {
      page: 1,
      pageSize: 10,
      status: ["completed"],
      sort: "startedAt",
    });
    expect(completed.total).toBe(3);
    expect(completed.rows.map((row) => row.startedAt.getTime())).toEqual([
      base,
      base + 2 * 60_000,
      base + 4 * 60_000,
    ]);
    await expect(repo.listRuns(other, automation.id, { page: 1, pageSize: 10 })).resolves.toEqual({
      rows: [],
      total: 0,
      page: 1,
      pageSize: 10,
    });
  });

  it("breaks ties between runs on id and puts unfinished runs last", async () => {
    const automation = await repo.insert(org, workflow(["message.sent"]));
    const startedAt = new Date("2026-11-02T00:00:00.000Z");
    for (const finishedAt of [null, new Date("2026-11-02T00:01:00.000Z"), null]) {
      await repo.insertRun(org, run(automation.id, { startedAt, finishedAt }));
    }
    const ids = (sort: "startedAt" | "-startedAt" | "finishedAt" | "-finishedAt") =>
      repo.listRuns(org, automation.id, { page: 1, pageSize: 10, sort }).then((page) => page.rows);
    const ascending = await ids("startedAt");
    expect(ascending.map((row) => row.id)).toEqual(ascending.map((row) => row.id).sort());
    const descending = await ids("-startedAt");
    expect(descending.map((row) => row.id)).toEqual(ascending.map((row) => row.id).reverse());
    for (const sort of ["finishedAt", "-finishedAt"] as const) {
      expect((await ids(sort)).map((row) => row.finishedAt === null)).toEqual([false, true, true]);
    }
  });

  it("pages, searches and sorts an organization's automations", async () => {
    const club = genId("organization");
    await pool.query(
      "insert into organizations (id, external_id, name, slug, owner_id) values ($1, $2, 'Paged Club', $1, $3)",
      [club, `ba_${club}`, sarah.user],
    );
    const welcome = await repo.insert(club, { ...workflow(["message.sent"]), name: "Welcome" });
    const digest = await repo.insert(club, {
      ...workflow(["message.sent"]),
      name: "Digest",
      description: "Weekly summary",
    });
    const hook = await repo.insert(club, {
      ...workflow(["message.sent"]),
      kind: "webhook",
      name: "https://crm.example.com/hooks",
      description: undefined,
    });
    const names = async (query: Parameters<typeof repo.listByOrg>[1]) =>
      (await repo.listByOrg(club, query)).rows.map((row) => row.id);
    expect(await repo.listByOrg(club, { page: 1, pageSize: 2, sort: "name" })).toMatchObject({
      total: 3,
      page: 1,
      pageSize: 2,
    });
    expect(await names({ page: 1, pageSize: 10, kind: "workflow", sort: "name" })).toEqual([
      digest.id,
      welcome.id,
    ]);
    expect(await names({ page: 2, pageSize: 1, kind: "workflow", sort: "-name" })).toEqual([
      digest.id,
    ]);
    expect(await names({ page: 1, pageSize: 10, sort: "createdAt" })).toEqual([
      welcome.id,
      digest.id,
      hook.id,
    ]);
    expect(await names({ page: 1, pageSize: 10, kind: "webhook" })).toEqual([hook.id]);
    expect(await names({ page: 1, pageSize: 10, search: "weekly" })).toEqual([digest.id]);
    expect(await names({ page: 1, pageSize: 10, search: "CRM.example" })).toEqual([hook.id]);
    expect((await repo.listByOrg(other, { page: 1, pageSize: 10 })).total).toBe(0);
  });

  it("searches workflows by trigger and action and webhooks by event", async () => {
    const club = genId("organization");
    await pool.query(
      "insert into organizations (id, external_id, name, slug, owner_id) values ($1, $2, 'Search Club', $1, $3)",
      [club, `ba_${club}`, sarah.user],
    );
    const granted = await repo.insert(club, {
      ...workflow(["entitlement.created"]),
      actions: [{ type: "addTag" as never, input: {} }],
    });
    const emailed = await repo.insert(club, workflow(["message.sent"]));
    const hook = await repo.insert(club, {
      ...workflow(["entitlement.deleted"]),
      kind: "webhook",
      name: "https://crm.example.com/hooks",
      description: undefined,
    });
    const names = async (query: Parameters<typeof repo.listByOrg>[1]) =>
      (await repo.listByOrg(club, query)).rows.map((row) => row.id).sort();
    expect(await names({ page: 1, pageSize: 10, kind: "workflow", search: "ENTITLEMENT" })).toEqual(
      [granted.id],
    );
    expect(await names({ page: 1, pageSize: 10, kind: "workflow", search: "sendemail" })).toEqual([
      emailed.id,
    ]);
    expect(await names({ page: 1, pageSize: 10, kind: "webhook", search: "deleted" })).toEqual([
      hook.id,
    ]);
    expect(await names({ page: 1, pageSize: 10, kind: "webhook", search: "sendEmail" })).toEqual(
      [],
    );
  });

  it("filters automations by enabled state and trigger and sorts by trigger, steps and trigger count", async () => {
    const club = genId("organization");
    await pool.query(
      "insert into organizations (id, external_id, name, slug, owner_id) values ($1, $2, 'Filter Club', $1, $3)",
      [club, `ba_${club}`, sarah.user],
    );
    const step = { type: "sendEmail" as const, input: { template: "accessGranted" } };
    const alpha = await repo.insert(club, {
      ...workflow(["progress.record.completed", "message.sent"]),
      name: "Alpha",
      actions: [step, step, step],
    });
    const beta = await repo.insert(club, {
      ...workflow(["message.sent"]),
      name: "Beta",
      actions: [step],
    });
    const gamma = await repo.insert(club, {
      ...workflow(["entitlement.granted"]),
      name: "Gamma",
      actions: [step, step],
    });
    await repo.update(club, beta.id, { enabled: false });
    const ids = async (query: Parameters<typeof repo.listByOrg>[1]) =>
      (await repo.listByOrg(club, query)).rows.map((row) => row.id);
    expect(await ids({ page: 1, pageSize: 10, enabled: false })).toEqual([beta.id]);
    expect(await ids({ page: 1, pageSize: 10, enabled: true, sort: "name" })).toEqual([
      alpha.id,
      gamma.id,
    ]);
    expect(await ids({ page: 1, pageSize: 10, trigger: ["message.sent"], sort: "name" })).toEqual([
      alpha.id,
      beta.id,
    ]);
    expect(
      (await repo.listByOrg(club, { page: 1, pageSize: 10, trigger: ["message.sent"] })).total,
    ).toBe(2);
    expect(
      await ids({
        page: 1,
        pageSize: 10,
        trigger: ["entitlement.granted", "progress.record.completed"],
        sort: "name",
      }),
    ).toEqual([alpha.id, gamma.id]);
    expect(await ids({ page: 1, pageSize: 10, sort: "trigger" })).toEqual([
      gamma.id,
      beta.id,
      alpha.id,
    ]);
    expect(await ids({ page: 1, pageSize: 10, sort: "-steps" })).toEqual([
      alpha.id,
      gamma.id,
      beta.id,
    ]);
    const byCount = await ids({ page: 1, pageSize: 10, sort: "triggerCount" });
    expect(byCount[2]).toBe(alpha.id);
    expect(new Set(byCount.slice(0, 2))).toEqual(new Set([beta.id, gamma.id]));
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

  it("lists, counts and reads only the person's in-app notifications", async () => {
    const own = [
      notification({ userId: james.user, createdAt: new Date("2026-11-01T00:00:00Z") }),
      notification({
        userId: james.user,
        category: "new_posts",
        createdAt: new Date("2026-11-02T00:00:00Z"),
      }),
      notification({ userId: james.user, inApp: false }),
    ];
    await repo.insertNotifications(org, [...own, notification({ userId: sarah.user })], []);

    const page = await repo.listNotifications(org, james.user, {}, { page: 1, pageSize: 1 });
    expect(page).toEqual({ items: [expect.objectContaining({ id: own[1]!.id })], total: 2 });
    expect(page.items.map((item) => item.id)).toEqual([own[1]!.id]);
    await expect(repo.findNotification(org, james.user, own[2]!.id)).resolves.toBeNull();
    await expect(repo.findNotification(org, sarah.user, own[0]!.id)).resolves.toBeNull();
    await expect(repo.unreadCounts(org, james.user, {}, [])).resolves.toEqual({
      unread: 2,
      org: 2,
      communities: [],
    });

    const first = new Date("2026-11-03T00:00:00Z");
    await expect(repo.markRead(org, james.user, own[0]!.id, first)).resolves.toBe(true);
    await expect(
      repo.markRead(org, james.user, own[0]!.id, new Date("2026-11-04T00:00:00Z")),
    ).resolves.toBe(true);
    expect((await repo.findNotification(org, james.user, own[0]!.id))?.readAt).toEqual(first);
    await expect(repo.markRead(org, sarah.user, own[1]!.id, first)).resolves.toBe(false);

    await expect(
      repo.markAllRead(org, james.user, { category: ["new_posts"] }, first),
    ).resolves.toBe(1);
    await expect(repo.unreadCounts(org, james.user, {}, [])).resolves.toEqual({
      unread: 0,
      org: 0,
      communities: [],
    });
    expect((await repo.unreadCounts(org, sarah.user, {}, [])).org).toBeGreaterThan(0);
  });

  it("counts the unread notifications matching the list's filters, by place", async () => {
    const lucy = { user: genId("user") };
    await pool.query("insert into users (id, email) values ($1, $2)", [
      lucy.user,
      `${lucy.user}@test`,
    ]);
    await pool.query("insert into org_users (org_id, id, user_id) values ($1, $2, $3)", [
      org,
      genId("orgUser"),
      lucy.user,
    ]);
    const [spring, autumn, closed] = [genId("community"), genId("community"), genId("community")];
    for (const id of [spring, autumn, closed]) {
      await pool.query(
        "insert into content_items (org_id, id, type) values ($1, $2, 'community')",
        [org, id],
      );
      await pool.query(
        "insert into communities (org_id, id, title, slug) values ($1, $2, 'Cohort', $2)",
        [org, id],
      );
    }
    const at = (communityId: string | null, over: Partial<NewNotification> = {}) =>
      notification({
        userId: lucy.user,
        communityId,
        scope: communityId ? "community" : "org",
        ...over,
      });
    const rows = [
      at(null),
      at(null, { category: "new_posts", type: "post.published", reasons: ["space_member"] }),
      at(spring),
      at(spring, { category: "comments", type: "comment.created", reasons: ["comment_author"] }),
      at(spring, { category: "comments", reasons: ["thread_participant"] }),
      at(autumn, { category: "new_posts" }),
      at(closed),
    ];
    await repo.insertNotifications(org, rows, []);
    await repo.markRead(org, lucy.user, rows[4]!.id, new Date());

    const open = [spring, autumn];
    await expect(repo.unreadCounts(org, lucy.user, {}, open)).resolves.toEqual({
      unread: 6,
      org: 2,
      communities: expect.arrayContaining([
        { communityId: spring, unread: 2 },
        { communityId: autumn, unread: 1 },
      ]),
    });
    const mentionsHere = await repo.unreadCounts(
      org,
      lucy.user,
      { communityId: spring, includeOrg: true, category: ["mentions"] },
      open,
    );
    expect(mentionsHere).toEqual({
      unread: 2,
      org: 1,
      communities: [{ communityId: spring, unread: 1 }],
    });
    const threads = await repo.unreadCounts(
      org,
      lucy.user,
      { reason: ["comment_author", "thread_participant"] },
      open,
    );
    expect(threads.unread).toBe(1);
    expect(
      (await repo.unreadCounts(org, lucy.user, { scope: "org", type: ["post.published"] }, open))
        .unread,
    ).toBe(1);
    for (const filter of [
      {},
      { communityId: spring, includeOrg: true, category: ["mentions"] },
      { scope: "community" as const, category: ["new_posts"] },
    ]) {
      const unread = await repo.listNotifications(
        org,
        lucy.user,
        { ...filter, unread: true },
        { page: 1, pageSize: 1 },
      );
      expect(
        (await repo.unreadCounts(org, lucy.user, filter, open)).unread,
        JSON.stringify(filter),
      ).toBe(unread.total);
    }
  });

  it("searches the person's notifications by the text stored with them and sorts by date", async () => {
    const tom = { user: genId("user") };
    await pool.query("insert into users (id, email) values ($1, $2)", [
      tom.user,
      `${tom.user}@test`,
    ]);
    await pool.query("insert into org_users (org_id, id, user_id) values ($1, $2, $3)", [
      org,
      genId("orgUser"),
      tom.user,
    ]);
    const rows = [
      notification({
        userId: tom.user,
        display: { postTitle: "Sourdough 100% rye", authorName: "Emma" },
        createdAt: new Date("2026-11-01T00:00:00Z"),
      }),
      notification({
        userId: tom.user,
        display: { postTitle: "Starter care", authorName: "Emma Stone" },
        createdAt: new Date("2026-11-02T00:00:00Z"),
      }),
      notification({
        userId: tom.user,
        display: { postTitle: "Shaping", authorName: "Oliver" },
        createdAt: new Date("2026-11-03T00:00:00Z"),
      }),
    ];
    await repo.insertNotifications(org, rows, []);
    const ids = (page: { items: { id: string }[] }) => page.items.map((item) => item.id);
    const emma = await repo.listNotifications(
      org,
      tom.user,
      {},
      { page: 1, pageSize: 20, search: "emma" },
    );
    expect(emma.total).toBe(2);
    expect(ids(emma)).toEqual([rows[1]!.id, rows[0]!.id]);
    const oldest = await repo.listNotifications(
      org,
      tom.user,
      {},
      { page: 1, pageSize: 20, sort: "createdAt" },
    );
    expect(ids(oldest)).toEqual(rows.map((row) => row.id));
    const literal = await repo.listNotifications(
      org,
      tom.user,
      {},
      { page: 1, pageSize: 20, search: "100%" },
    );
    expect(ids(literal)).toEqual([rows[0]!.id]);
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
    await expect(repo.listRuns(org, automationId, { page: 1, pageSize: 10 })).resolves.toEqual({
      rows: [],
      total: 0,
      page: 1,
      pageSize: 10,
    });
  });
});
