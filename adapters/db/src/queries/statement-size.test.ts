import { drizzle } from "drizzle-orm/node-postgres";
import { describe, expect, it } from "vitest";
import { createFileUrls } from "@headless-lms/core/assets";
import { orgRoleSet, type RoleDefinition } from "@headless-lms/core/organizations";
import { DrizzleAutomationsQueries } from "./automations.js";
import { DrizzleCommentsQueries } from "./discussion/comments.js";
import type { QueryDb } from "./db.js";

const none = { org: false, content: [] };
const viewer = { orgId: "org_1", viewerId: "usr_1" };
const fileUrls = createFileUrls((key) => `https://cdn.test/${key}`);
const page = { page: 1, pageSize: 20 };

const LISTS: Record<string, (db: QueryDb, roles: readonly RoleDefinition[]) => Promise<unknown>> = {
  notifications: (db, defaults) =>
    new DrizzleAutomationsQueries(db, {
      roles: orgRoleSet(defaults),
      fileUrls,
    }).listMemberNotifications(page, {
      ...viewer,
      communities: { reads: none, moderates: none },
      courses: { reads: none, moderates: none },
    }),
  comments: (db, defaults) =>
    new DrizzleCommentsQueries(db, { roles: orgRoleSet(defaults), fileUrls }).listComments(
      { ...page, courseId: "crs_1" },
      {
        ...viewer,
        courses: { reads: none, moderates: { org: true, content: [] } },
        communities: { reads: none, moderates: none },
      },
    ),
};

async function statementOf(
  read: (db: QueryDb, roles: readonly RoleDefinition[]) => Promise<unknown>,
  roles: readonly RoleDefinition[],
) {
  const statements: { length: number; parameters: number }[] = [];
  const client = {
    async query(config: string | { text: string }, parameters: unknown[] = []) {
      const text = typeof config === "string" ? config : config.text;
      statements.push({ length: text.length, parameters: parameters.length });
      return { rows: [], rowCount: 0 };
    },
  };
  await read(drizzle({ client: client as never }), roles);
  expect(statements).toHaveLength(1);
  return statements[0]!;
}

const standard = orgRoleSet().defaults;
const [first] = standard;
const longer = [...standard, { ...first!, key: "coach", name: "Coach", team: true }];

describe("a list that shows people", () => {
  it.each([
    ["notifications", { length: 36_000, parameters: 90 }],
    ["comments", { length: 29_000, parameters: 60 }],
  ])("sends %s in a statement that the role set does not grow", async (name, most) => {
    const sent = await statementOf(LISTS[name]!, standard);
    expect(sent.length).toBeLessThan(most.length);
    expect(sent.parameters).toBeLessThan(most.parameters);
    expect(await statementOf(LISTS[name]!, longer)).toEqual(sent);
  });
});
