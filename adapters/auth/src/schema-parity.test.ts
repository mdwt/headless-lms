import { describe, expect, it } from "vitest";
import { getAuthTables, getSchema } from "better-auth/db";
import { getTableColumns } from "drizzle-orm";
import { getTableConfig, type IndexedColumn, type PgTable } from "drizzle-orm/pg-core";
import * as authSchema from "@headless-lms/adapter-db/schema/better-auth";
import { buildAuthOptions } from "./better-auth.js";
import type { CreateAuthOptions } from "./types.js";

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
  hooks: {
    beforeUserCreate: noop,
    sendResetPassword: noop,
    onPasswordReset: noop,
    sendMagicLink: noop,
  } as unknown as CreateAuthOptions["hooks"],
  mcp: {
    oauthEnabled: true,
    resource: "http://localhost:8100/mcp",
    loginPage: "http://localhost:8101/login",
    consentPage: "http://localhost:8101/oauth/consent",
    orgPickerPage: "http://localhost:8101/onboarding/select-organization",
  },
};

describe("better-auth drizzle schema", () => {
  const models = getSchema(buildAuthOptions(options));

  for (const [model, definition] of Object.entries(models)) {
    it(`maps every ${model} field`, () => {
      const table = (authSchema as unknown as Record<string, PgTable | undefined>)[model];
      expect(table, `no export named ${model} in schema/better-auth.ts`).toBeDefined();
      const columns = getTableColumns(table as PgTable);
      for (const field of Object.keys(definition.fields)) {
        expect(columns, `${model}.${field}`).toHaveProperty(field);
      }
    });
  }

  it("indexes every field better-auth marks as an index", () => {
    const missing = Object.entries(getAuthTables(buildAuthOptions(options))).flatMap(
      ([model, definition]) => {
        const table = (authSchema as unknown as Record<string, PgTable>)[model]!;
        const columns = getTableColumns(table);
        const indexed = getTableConfig(table).indexes.map(
          ({ config }) => (config.columns[0] as IndexedColumn).name,
        );
        return Object.entries(definition.fields)
          .filter(([, attributes]) => attributes.index)
          .map(([field]) => columns[field]!)
          .filter((column) => !column.isUnique && !indexed.includes(column.name))
          .map((column) => `${model}.${column.name}`);
      },
    );
    expect(missing).toEqual([]);
  });
});

describe("mcp oauth off", () => {
  const off: CreateAuthOptions = {
    ...options,
    baseUrl: "http://api.internal:8000",
    mcp: {
      ...options.mcp,
      oauthEnabled: false,
      resource: "http://api.internal:8000/mcp",
    },
  };

  it("builds options for a plain-http public url without the oauth plugins", () => {
    const ids = (built: ReturnType<typeof buildAuthOptions>) => built.plugins.map((p) => p.id);
    const enabled = ids(buildAuthOptions(options));
    const disabled = ids(buildAuthOptions(off));
    const oauthOnly = enabled.filter((id) => !disabled.includes(id));
    expect(oauthOnly.length).toBeGreaterThan(0);
    expect(disabled).toEqual(enabled.filter((id) => !oauthOnly.includes(id)));
    expect(getSchema(buildAuthOptions(off))).not.toHaveProperty("oauthClient");
  });

  it("refuses to build the oauth plugins for that url", () => {
    expect(() => buildAuthOptions({ ...off, mcp: { ...off.mcp, oauthEnabled: true } })).toThrow(
      /HTTPS/,
    );
  });
});
