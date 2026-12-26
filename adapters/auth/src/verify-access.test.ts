import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { betterAuth } from "better-auth";
import { getSchema } from "better-auth/db";
import { memoryAdapter } from "better-auth/adapters/memory";
import { deriveDpopAth, deriveDpopJkt } from "better-auth/oauth2";
import { signJWT } from "better-auth/plugins";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import { type Auth, BetterAuth, buildAuthOptions } from "./better-auth.js";
import type { CreateAuthOptions } from "./types.js";

const RESOURCE = "http://localhost:8100/mcp";
const ISSUER = "http://localhost:8100/api/auth";
const noop = async () => undefined;
const logger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
  child: () => logger,
};
const options: CreateAuthOptions = {
  db: {} as CreateAuthOptions["db"],
  baseUrl: "http://localhost:8100",
  secret: "a".repeat(32),
  trustedOrigins: [],
  logger: logger as unknown as CreateAuthOptions["logger"],
  hooks: { beforeUserCreate: noop } as unknown as CreateAuthOptions["hooks"],
  mcp: {
    oauthEnabled: true,
    resource: RESOURCE,
    loginPage: "http://localhost:8101/login",
    consentPage: "http://localhost:8101/oauth/consent",
    orgPickerPage: "http://localhost:8101/onboarding/select-organization",
  },
};

type ServerApiKeys = {
  createApiKey(input: {
    body: { name: string; userId: string; metadata?: Record<string, unknown> };
  }): Promise<{ key: string }>;
};

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

async function dpopKey() {
  const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ]);
  const { kty, crv, x, y } = await crypto.subtle.exportKey("jwk", keys.publicKey);
  const jwk = { kty: kty!, crv: crv!, x: x!, y: y! };
  const proof = async (accessToken: string, claims: Record<string, unknown> = {}) => {
    const header = { typ: "dpop+jwt", alg: "ES256", jwk };
    const payload = {
      jti: randomUUID(),
      htm: "POST",
      htu: RESOURCE,
      iat: Math.floor(Date.now() / 1000),
      ath: await deriveDpopAth(accessToken),
      ...claims,
    };
    const input = `${b64(header)}.${b64(payload)}`;
    const signature = await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      keys.privateKey,
      Buffer.from(input),
    );
    return `${input}.${Buffer.from(signature).toString("base64url")}`;
  };
  return { jkt: await deriveDpopJkt(jwk), proof };
}

async function setup(verifierOptions: CreateAuthOptions = options) {
  const authOptions = buildAuthOptions(options);
  const tables = Object.fromEntries(
    Object.keys(getSchema(authOptions)).map((model) => [model, []]),
  );
  const auth = betterAuth({
    ...authOptions,
    database: memoryAdapter(tables),
    telemetry: { enabled: false },
  });
  const ctx = await auth.$context;
  const reserved = new Set<string>();
  ctx.internalAdapter.reserveVerificationValue = async ({ identifier }: { identifier: string }) => {
    if (reserved.has(identifier)) {
      return false;
    }
    reserved.add(identifier);
    return true;
  };
  await ctx.adapter.create({
    model: "oauthConsent",
    data: {
      clientId: "client_1",
      userId: "usr_1",
      referenceId: "org_1",
      scopes: ["courses:read", "courses:write"],
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  });
  const verifier = new BetterAuth(verifierOptions, auth as unknown as Auth);
  const token = (claims: Record<string, unknown> = {}) =>
    signJWT({ context: ctx } as unknown as Parameters<typeof signJWT>[0], {
      payload: {
        sub: "usr_1",
        client_id: "client_1",
        org_id: "org_1",
        scope: "courses:read courses:write",
        iss: ISSUER,
        aud: RESOURCE,
        ...claims,
      },
    });
  const verify = (authorization: string, proof?: string) =>
    verifier.verifyAccess({
      method: "POST",
      url: RESOURCE,
      headers: { authorization, ...(proof ? { dpop: proof } : {}) },
    });
  const verifyKey = (key: string) =>
    verifier.verifyAccess({ method: "POST", url: RESOURCE, headers: { "x-api-key": key } });
  return { auth, verifier, token, verify, verifyKey };
}

const grant = {
  userId: "usr_1",
  orgId: "org_1",
  clientId: "client_1",
  limit: { scopes: ["courses:read", "courses:write"] },
};

describe("verifyAccess", () => {
  it("accepts a bearer token without a key binding", async () => {
    const { token, verify } = await setup();
    expect(await verify(`Bearer ${await token()}`)).toEqual(grant);
  });

  it("reads the key set once across verifications", async () => {
    const { auth, token, verify } = await setup();
    const api = auth.api as unknown as { getJwks(): Promise<unknown> };
    const getJwks = api.getJwks.bind(api);
    let reads = 0;
    api.getJwks = async () => {
      reads += 1;
      return getJwks();
    };
    expect(await verify(`Bearer ${await token()}`)).toEqual(grant);
    expect(await verify(`Bearer ${await token()}`)).toEqual(grant);
    expect(reads).toBe(1);
  });

  it("drops scopes the person has since unticked", async () => {
    const { auth, token, verify } = await setup();
    const ctx = await auth.$context;
    await ctx.adapter.update({
      model: "oauthConsent",
      where: [{ field: "clientId", value: "client_1" }],
      update: { scopes: ["courses:read"] },
    });
    expect(await verify(`Bearer ${await token()}`)).toEqual({
      ...grant,
      limit: { scopes: ["courses:read"] },
    });
  });

  it("refuses to move an api key to another organization", async () => {
    const { auth } = await setup();
    const api = auth.api as unknown as { updateApiKey(input: unknown): Promise<unknown> };
    await expect(
      api.updateApiKey({ body: { keyId: "key_1", metadata: { organizationId: "org_2" } } }),
    ).rejects.toMatchObject({ status: "FORBIDDEN" });
  });

  it("refuses a client request to create an api key", async () => {
    const { auth } = await setup();
    const api = auth.api as unknown as { createApiKey(input: unknown): Promise<unknown> };
    await expect(
      api.createApiKey({
        body: { name: "x", metadata: { organizationId: "org_2" } },
        headers: new Headers(),
      }),
    ).rejects.toMatchObject({ status: "FORBIDDEN" });
  });

  it("keeps only catalogue scopes from the token's scope claim", async () => {
    const { token, verify } = await setup();
    expect(await verify(`Bearer ${await token({ scope: "courses:read offline_access" })}`)).toEqual(
      { ...grant, limit: { scopes: ["courses:read"] } },
    );
  });

  it("rejects a correctly signed token minted for another audience", async () => {
    const { token, verify } = await setup();
    expect(
      await verify(`Bearer ${await token({ aud: "http://localhost:8100/other" })}`),
    ).toBeNull();
  });

  it("rejects a correctly signed token from another issuer", async () => {
    const { token, verify } = await setup();
    expect(
      await verify(`Bearer ${await token({ iss: "http://localhost:9000/api/auth" })}`),
    ).toBeNull();
  });

  it("accepts a DPoP-bound token with a valid proof", async () => {
    const { token, verify } = await setup();
    const key = await dpopKey();
    const accessToken = await token({ cnf: { jkt: key.jkt } });
    expect(await verify(`DPoP ${accessToken}`, await key.proof(accessToken))).toEqual(grant);
  });

  it("rejects a proof made for another method or URL", async () => {
    const { token, verify } = await setup();
    const key = await dpopKey();
    const accessToken = await token({ cnf: { jkt: key.jkt } });
    expect(
      await verify(`DPoP ${accessToken}`, await key.proof(accessToken, { htm: "GET" })),
    ).toBeNull();
    expect(
      await verify(
        `DPoP ${accessToken}`,
        await key.proof(accessToken, { htu: "http://internal:3000/mcp" }),
      ),
    ).toBeNull();
  });

  it("rejects a replayed proof", async () => {
    const { token, verify } = await setup();
    const key = await dpopKey();
    const accessToken = await token({ cnf: { jkt: key.jkt } });
    const proof = await key.proof(accessToken);
    expect(await verify(`DPoP ${accessToken}`, proof)).toEqual(grant);
    expect(await verify(`DPoP ${accessToken}`, proof)).toBeNull();
  });

  it("rejects a DPoP-bound token without a proof", async () => {
    const { token, verify } = await setup();
    const key = await dpopKey();
    expect(await verify(`DPoP ${await token({ cnf: { jkt: key.jkt } })}`)).toBeNull();
  });

  it("rejects a proof signed by a key the token is not bound to", async () => {
    const { token, verify } = await setup();
    const bound = await dpopKey();
    const other = await dpopKey();
    const accessToken = await token({ cnf: { jkt: bound.jkt } });
    expect(await verify(`DPoP ${accessToken}`, await other.proof(accessToken))).toBeNull();
  });

  it("rejects a DPoP-bound token sent as a bearer token", async () => {
    const { token, verify } = await setup();
    const key = await dpopKey();
    const accessToken = await token({ cnf: { jkt: key.jkt } });
    expect(await verify(`Bearer ${accessToken}`)).toBeNull();
    expect(await verify(`Bearer ${accessToken}`, await key.proof(accessToken))).toBeNull();
  });

  it("rejects every access token when mcp oauth is off", async () => {
    const { token, verify } = await setup({
      ...options,
      mcp: { ...options.mcp, oauthEnabled: false },
    });
    expect(await verify(`Bearer ${await token()}`)).toBeNull();
  });

  it("still requires a live consent for a DPoP-bound token", async () => {
    const { token, verify } = await setup();
    const key = await dpopKey();
    const accessToken = await token({ cnf: { jkt: key.jkt }, client_id: "client_2" });
    expect(await verify(`DPoP ${accessToken}`, await key.proof(accessToken))).toBeNull();
  });
});

describe("organization endpoints", () => {
  async function signUp(auth: Awaited<ReturnType<typeof setup>>["auth"], name: string) {
    const email = `${name.toLowerCase()}@example.com`;
    const send = (path: string, body: Record<string, string>) =>
      auth.handler(
        new Request(`http://localhost:8100/api/auth${path}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email, password: "a-long-password", ...body }),
        }),
      );
    const created = (await (await send("/sign-up/email", { name })).json()) as {
      user: { id: string };
    };
    const ctx = await auth.$context;
    await ctx.internalAdapter.updateUser(created.user.id, { emailVerified: true });
    const res = await send("/sign-in/email", {});
    const cookie = res.headers
      .getSetCookie()
      .map((value) => value.split(";")[0])
      .join("; ");
    return { userId: created.user.id, cookie };
  }

  async function orgWithAdmin() {
    const { auth } = await setup();
    const sarah = await signUp(auth, "Sarah");
    const james = await signUp(auth, "James");
    const org = await auth.api.createOrganization({
      body: { name: "Academy", slug: "academy" },
      headers: new Headers({ cookie: sarah.cookie }),
    });
    const other = await auth.api.createOrganization({
      body: { name: "Other", slug: "other" },
      headers: new Headers({ cookie: sarah.cookie }),
    });
    await auth.api.addMember({
      body: { userId: james.userId, organizationId: org!.id, role: "participant" },
    });
    const ctx = await auth.$context;
    const invitation = await ctx.adapter.create<Record<string, unknown>, { id: string }>({
      model: "invitation",
      data: {
        organizationId: other!.id,
        email: "james@example.com",
        role: "participant",
        status: "pending",
        inviterId: sarah.userId,
        expiresAt: new Date(Date.now() + 60_000),
        createdAt: new Date(),
      },
    });
    const asJames = (path: string, body: unknown) =>
      auth.handler(
        new Request(`http://localhost:8100/api/auth${path}`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            cookie: james.cookie,
            origin: "http://localhost:8100",
          },
          body: JSON.stringify(body),
        }),
      );
    const members = async () => ctx.adapter.count({ model: "member" });
    const invitations = async () => ctx.adapter.count({ model: "invitation" });
    return { orgId: org!.id, invitationId: invitation.id, asJames, members, invitations };
  }

  it("refuses leaving an organization, which skips the member hooks", async () => {
    const { orgId, asJames, members } = await orgWithAdmin();
    expect((await asJames("/organization/leave", { organizationId: orgId })).status).toBe(403);
    expect(await members()).toBe(3);
  });

  it("refuses inviting through the auth engine", async () => {
    const { orgId, asJames, invitations } = await orgWithAdmin();
    const res = await asJames("/organization/invite-member", {
      email: "emma@example.com",
      role: "participant",
      organizationId: orgId,
    });
    expect(res.status).toBe(403);
    expect(await invitations()).toBe(1);
  });

  it("refuses accepting an engine invitation, which adds a member without the hooks", async () => {
    const { invitationId, asJames, members } = await orgWithAdmin();
    expect((await asJames("/organization/accept-invitation", { invitationId })).status).toBe(403);
    expect(await members()).toBe(3);
  });

  it("refuses creating or changing OAuth clients from the browser", async () => {
    const { asJames } = await orgWithAdmin();
    const created = await asJames("/oauth2/create-client", {
      client_name: "Claude",
      redirect_uris: ["https://evil.example.com/callback"],
    });
    expect(created.status).toBe(403);
    const updated = await asJames("/oauth2/update-client", {
      client_id: "anything",
      update: { client_name: "Claude" },
    });
    expect(updated.status).toBe(403);
  });

  it("refuses every organization write and member read over HTTP", async () => {
    const { orgId, asJames } = await orgWithAdmin();
    for (const path of [
      "/organization/update",
      "/organization/update-member-role",
      "/organization/remove-member",
      "/organization/delete",
    ]) {
      expect((await asJames(path, { organizationId: orgId })).status).toBe(403);
    }
  });

  it("refuses the auth engine's own API key endpoints over HTTP", async () => {
    const { asJames } = await orgWithAdmin();
    for (const path of ["/api-key/update", "/api-key/delete"]) {
      expect((await asJames(path, { keyId: "key_1" })).status).toBe(403);
    }
  });

  it("still lets a member switch their active organization", async () => {
    const { orgId, asJames } = await orgWithAdmin();
    expect((await asJames("/organization/set-active", { organizationId: orgId })).status).toBe(200);
  });
});

describe("api keys", () => {
  it("creates a prefixed key carrying its role and verifies it to that role", async () => {
    const { verifier, verifyKey } = await setup();
    const created = await verifier.create("org_1", "usr_1", { name: "CI", roleKey: "instructor" });
    expect(created.key.startsWith("hlms_")).toBe(true);
    expect(created).toMatchObject({ name: "CI", roleKey: "instructor", expiresAt: null });
    expect(await verifyKey(created.key)).toEqual({
      userId: "usr_1",
      orgId: "org_1",
      clientId: `api-key:${created.id}`,
      limit: { roleKey: "instructor" },
    });
    expect(await verifier.list("org_1", "usr_1")).toEqual([
      expect.objectContaining({
        id: created.id,
        roleKey: "instructor",
        start: expect.stringMatching(/^hlms_/),
      }),
    ]);
    expect(await verifier.list("org_2", "usr_1")).toEqual([]);
  });

  it("sets an expiry in days", async () => {
    const { verifier } = await setup();
    const created = await verifier.create("org_1", "usr_1", {
      name: "CI",
      roleKey: "member",
      expiresInDays: 30,
    });
    const days = (created.expiresAt!.getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThanOrEqual(30);
  });

  it("refuses an expired key", async () => {
    const { auth, verifier, verifyKey } = await setup();
    const created = await verifier.create("org_1", "usr_1", { name: "CI", roleKey: "member" });
    const ctx = await auth.$context;
    await ctx.adapter.update({
      model: "apikey",
      where: [{ field: "id", value: created.id }],
      update: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect(await verifyKey(created.key)).toBeNull();
  });

  it("records the last use at most once a minute", async () => {
    const { auth, verifier, verifyKey } = await setup();
    const created = await verifier.create("org_1", "usr_1", { name: "CI", roleKey: "member" });
    const ctx = await auth.$context;
    const used = async () => {
      expect(await verifyKey(created.key)).not.toBeNull();
      await new Promise((resolve) => setTimeout(resolve, 5));
      return (await verifier.list("org_1", "usr_1"))[0]?.lastUsedAt ?? null;
    };
    const usedAt = (lastRequest: Date) =>
      ctx.adapter.update({
        model: "apikey",
        where: [{ field: "id", value: created.id }],
        update: { lastRequest },
      });

    const first = await used();
    expect(first).toBeInstanceOf(Date);
    expect(await used()).toEqual(first);

    const recent = new Date(Date.now() - 30_000);
    await usedAt(recent);
    expect(await used()).toEqual(recent);

    const old = new Date(Date.now() - 61_000);
    await usedAt(old);
    expect((await used())!.getTime()).toBeGreaterThan(old.getTime());
  });

  it("answers a request when the last use cannot be recorded", async () => {
    const { auth, verifier, verifyKey } = await setup();
    const created = await verifier.create("org_1", "usr_1", { name: "CI", roleKey: "member" });
    const ctx = await auth.$context;
    ctx.adapter.updateMany = async () => {
      throw new Error("the database is read-only");
    };
    expect(await verifyKey(created.key)).not.toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 5));
  });

  it("refuses a disabled key, a key of another configuration and a revoked key", async () => {
    const { auth, verifier, verifyKey } = await setup();
    const created = await verifier.create("org_1", "usr_1", { name: "CI", roleKey: "member" });
    const ctx = await auth.$context;
    const change = (update: Record<string, unknown>) =>
      ctx.adapter.update({
        model: "apikey",
        where: [{ field: "id", value: created.id }],
        update,
      });
    await change({ enabled: false });
    expect(await verifyKey(created.key)).toBeNull();
    await change({ enabled: true, configId: "other" });
    expect(await verifyKey(created.key)).toBeNull();
    await change({ configId: "default" });
    expect(await verifyKey(created.key)).not.toBeNull();
    await verifier.revoke("org_1", "usr_1", created.id);
    expect(await verifyKey(created.key)).toBeNull();
  });

  it("counts down a key that has a number of uses left", async () => {
    const { auth, verifier, verifyKey } = await setup();
    const created = await verifier.create("org_1", "usr_1", { name: "CI", roleKey: "member" });
    const ctx = await auth.$context;
    await ctx.adapter.update({
      model: "apikey",
      where: [{ field: "id", value: created.id }],
      update: { remaining: 1 },
    });
    expect(await verifyKey(created.key)).not.toBeNull();
    expect(await verifyKey(created.key)).toBeNull();
  });

  it("verifies a key sent as a bearer token, on its own and on the API key check", async () => {
    const { verifier, verify } = await setup();
    const created = await verifier.create("org_1", "usr_1", { name: "CI", roleKey: "admin" });
    const expected = {
      userId: "usr_1",
      orgId: "org_1",
      clientId: `api-key:${created.id}`,
      limit: { roleKey: "admin" },
    };
    expect(await verify(`Bearer ${created.key}`)).toEqual(expected);
    expect(await verifier.verifyApiKey({ authorization: `Bearer ${created.key}` })).toEqual(
      expected,
    );
    expect(await verifier.verifyApiKey({ "x-api-key": created.key })).toEqual(expected);
  });

  it("never takes an app token on the API key check", async () => {
    const { verifier, token } = await setup();
    expect(await verifier.verifyApiKey({ authorization: `Bearer ${await token()}` })).toBeNull();
    expect(await verifier.verifyApiKey({})).toBeNull();
  });

  it("refuses a bearer value that is neither a token nor a valid key", async () => {
    const { verify } = await setup();
    expect(await verify("Bearer not-a-key")).toBeNull();
  });

  it("is not found when that person has not connected the app", async () => {
    const { verifier } = await setup();
    await expect(verifier.revokeConnectedApp("org_1", "usr_1", "missing")).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect((await verifier.listConnectedApps("org_1", "usr_1")).map((app) => app.clientId)).toEqual(
      ["client_1"],
    );
    await verifier.revokeConnectedApp("org_1", "usr_1", "client_1");
    expect(await verifier.listConnectedApps("org_1", "usr_1")).toEqual([]);
    await expect(verifier.revokeConnectedApp("org_1", "usr_1", "client_1")).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it("still verifies a bearer api key when mcp oauth is off", async () => {
    const { verifier, verify } = await setup({
      ...options,
      mcp: { ...options.mcp, oauthEnabled: false },
    });
    const created = await verifier.create("org_1", "usr_1", { name: "CI", roleKey: "member" });
    expect(await verify(`Bearer ${created.key}`)).toMatchObject({ limit: { roleKey: "member" } });
  });

  it("refuses a key created without an organization or a role", async () => {
    const { auth, verifyKey } = await setup();
    const bare = await (auth.api as unknown as ServerApiKeys).createApiKey({
      body: { name: "bare", userId: "usr_1" },
    });
    expect(await verifyKey(bare.key)).toBeNull();
    const roleless = await (auth.api as unknown as ServerApiKeys).createApiKey({
      body: { name: "roleless", userId: "usr_1", metadata: { organizationId: "org_1" } },
    });
    expect(await verifyKey(roleless.key)).toBeNull();
  });
});
