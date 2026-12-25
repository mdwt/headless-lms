import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { getOrgAdapter } from "better-auth/plugins/organization";
import { createDb, runMigrations } from "@headless-lms/adapter-db";
import * as authSchema from "@headless-lms/adapter-db/schema/better-auth";
import { genId, prefixId } from "@headless-lms/core/shared/id";
import { createAuth } from "./better-auth.js";
import type { CreateAuthOptions } from "./types.js";

const url = process.env.TEST_DATABASE_URL;
const noop = async () => undefined;
const errors: unknown[] = [];
const logger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: (...args: unknown[]) => errors.push(args),
  child: () => logger,
};

describe.skipIf(!url)("the joins better-auth makes, on Postgres", () => {
  let db: ReturnType<typeof createDb>;
  let auth: ReturnType<typeof createAuth>;
  const statements: string[] = [];
  const at = new Date("2026-05-04T10:20:30.456Z");
  const later = new Date("2099-01-01T00:00:00.000Z");
  const sarah = genId("user");
  const james = genId("user");
  const acme = genId("organization");
  const token = prefixId("id");
  const email = `${sarah}@example.com`.toLowerCase();

  const context = async () => await auth.$context;
  const organizations = async () =>
    getOrgAdapter((await context()) as unknown as Parameters<typeof getOrgAdapter>[0], {});

  beforeAll(async () => {
    await runMigrations(url!);
    db = createDb(url!);
    const query = db.$client.query.bind(db.$client);
    db.$client.query = ((...args: Parameters<typeof query>) => {
      const sent = args[0] as string | { text: string };
      statements.push(typeof sent === "string" ? sent : sent.text);
      return query(...args);
    }) as typeof db.$client.query;
    auth = createAuth({
      db,
      baseUrl: "http://localhost:8100",
      secret: "a".repeat(32),
      trustedOrigins: [],
      logger: logger as unknown as CreateAuthOptions["logger"],
      hooks: {
        beforeUserCreate: noop,
        sendResetPassword: noop,
        onPasswordReset: noop,
        sendMagicLink: noop,
      } as unknown as CreateAuthOptions["hooks"],
      mcp: {
        oauthEnabled: false,
        resource: "http://localhost:8100/mcp",
        loginPage: "http://localhost:8101/login",
        consentPage: "http://localhost:8101/oauth/consent",
        orgPickerPage: "http://localhost:8101/onboarding/select-organization",
      },
    });
    await context();
    await db.insert(authSchema.user).values([
      { id: sarah, name: "Sarah Lee", email, emailVerified: true, createdAt: at, updatedAt: at },
      { id: james, name: "James Lee", email: `${james}@example.com`, createdAt: at, updatedAt: at },
    ]);
    await db
      .insert(authSchema.organization)
      .values({ id: acme, name: "Acme", slug: acme.toLowerCase(), createdAt: at });
    await db.insert(authSchema.session).values({
      id: prefixId("id"),
      token,
      userId: sarah,
      activeOrganizationId: acme,
      expiresAt: later,
      createdAt: at,
      updatedAt: at,
    });
    await db.insert(authSchema.account).values(
      ["credential", "google"].map((providerId) => ({
        id: prefixId("id"),
        accountId: sarah,
        providerId,
        userId: sarah,
        createdAt: at,
        updatedAt: at,
      })),
    );
    await db.insert(authSchema.member).values(
      [sarah, james].map((userId) => ({
        id: prefixId("id"),
        organizationId: acme,
        userId,
        role: "participant",
        createdAt: at,
      })),
    );
    await db.insert(authSchema.invitation).values({
      id: prefixId("id"),
      organizationId: acme,
      email,
      role: "participant",
      inviterId: james,
      expiresAt: later,
      createdAt: at,
    });
  });

  beforeEach(() => {
    statements.length = 0;
    errors.length = 0;
  });

  afterAll(async () => {
    await db?.$client.query("delete from ba_organization where id = $1", [acme]);
    await db?.$client.query("delete from ba_user where id = any($1)", [[sarah, james]]);
    await db?.$client.end();
  });

  function expectOne(): void {
    expect(statements).toHaveLength(1);
    expect(errors).toEqual([]);
  }

  it("a session comes with its user, dates and all, in one statement", async () => {
    const found = await (await context()).internalAdapter.findSession(token);
    expectOne();
    expect(found).toMatchObject({
      session: { token, userId: sarah, activeOrganizationId: acme, expiresAt: later },
      user: { id: sarah, email, name: "Sarah Lee", emailVerified: true, createdAt: at },
    });
    expect(found?.session).not.toHaveProperty("user");
  });

  it("a session no longer there is no session", async () => {
    expect(await (await context()).internalAdapter.findSession("none")).toBeNull();
    expectOne();
  });

  it("several sessions come with their users", async () => {
    const found = await (await context()).internalAdapter.findSessions([token, "none"]);
    expectOne();
    expect(found).toMatchObject([{ session: { token }, user: { id: sarah } }]);
  });

  it("a person comes with their accounts", async () => {
    const found = await (
      await context()
    ).internalAdapter.findUserByEmail(email, { includeAccounts: true });
    expectOne();
    expect(found?.user.id).toBe(sarah);
    expect(found?.accounts.map((account) => account.providerId).sort()).toEqual([
      "credential",
      "google",
    ]);
  });

  it("a member comes with their user", async () => {
    const found = await (
      await organizations()
    ).findMemberByOrgId({ userId: sarah, organizationId: acme });
    expectOne();
    expect(found).toMatchObject({ userId: sarah, user: { name: "Sarah Lee", email } });
  });

  it("a person's memberships come with their organizations", async () => {
    const found = await (await organizations()).listOrganizations(sarah);
    expectOne();
    expect(found).toMatchObject([{ id: acme, name: "Acme", createdAt: at }]);
  });

  it("a person's invitations come with their organizations", async () => {
    const found = await (await organizations()).listUserInvitations(email);
    expectOne();
    expect(found).toMatchObject([{ email, organizationName: "Acme" }]);
  });

  it("an organization comes with its members and invitations", async () => {
    const found = await (await organizations()).findFullOrganization({ organizationId: acme });
    expect(statements).toHaveLength(2);
    expect(errors).toEqual([]);
    expect(found?.members.map((member) => member.userId).sort()).toEqual([sarah, james].sort());
    expect(found?.invitations).toMatchObject([{ email, inviterId: james }]);
  });
});
