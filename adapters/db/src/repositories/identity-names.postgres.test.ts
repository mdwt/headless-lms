import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { genId } from "@headless-lms/core/shared/id";
import { runMigrations } from "../migrate.js";
import { DrizzleIdentityRepository } from "./identity.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("identity display names on Postgres", () => {
  let pool: pg.Pool;
  let repo: DrizzleIdentityRepository;
  const run = genId("user").slice(-8).toLowerCase();
  const users = {
    sarah: genId("user"),
    james: genId("user"),
    blank: genId("user"),
    emma: genId("user"),
  };

  async function user(id: string, names: [string | null, string | null], displayName?: string) {
    await pool.query(
      "insert into users (id, email, first_name, last_name) values ($1, $2, $3, $4)",
      [id, `${id}.${run}@example.com`, ...names],
    );
    if (displayName !== undefined) {
      await pool.query("insert into user_profiles (user_id, display_name) values ($1, $2)", [
        id,
        displayName,
      ]);
    }
  }

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url });
    repo = new DrizzleIdentityRepository(drizzle(pool));
    await user(users.sarah, ["Sarah", "Lee"], "  Profe Sarah  ");
    await user(users.james, ["James", "Park"]);
    await user(users.blank, ["", null], "   ");
    await user(users.emma, ["Emma", null], "");
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("names each person by their trimmed display name, else their first and last name, and leaves out people with neither", async () => {
    expect(
      await repo.findDisplayNames([users.sarah, users.james, users.blank, users.emma, "usr_none"]),
    ).toEqual({
      [users.sarah]: "Profe Sarah",
      [users.james]: "James Park",
      [users.emma]: "Emma",
    });
  });
});
