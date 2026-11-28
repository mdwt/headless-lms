import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { genId } from "@headless-lms/core/shared/id";
import { runMigrations } from "../migrate.js";
import { DrizzleIdentityRepository } from "./identity.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("people on Postgres", () => {
  let pool: pg.Pool;
  let repo: DrizzleIdentityRepository;
  const run = genId("user").slice(-8).toLowerCase();
  const people = {
    sarah: { id: genId("user"), first: "Sarah", last: "Lee", display: "Chef Sarah" },
    james: { id: genId("user"), first: "James", last: "Brown", display: null },
    emma: { id: genId("user"), first: "Emma", last: "Adams", display: null },
    nobody: { id: genId("user"), first: null, last: null, display: null },
  };
  const emailOf = (name: string) => `${name}.${run}@example.com`;

  beforeAll(async () => {
    await runMigrations(url!);
    pool = new pg.Pool({ connectionString: url });
    repo = new DrizzleIdentityRepository(drizzle(pool));
    for (const [name, person] of Object.entries(people)) {
      await pool.query(
        "insert into users (id, external_id, email, first_name, last_name) values ($1, $2, $3, $4, $5)",
        [person.id, `ba_${person.id}`, emailOf(name), person.first, person.last],
      );
    }
    await pool.query(
      "insert into ba_user (id, name, email, email_verified, image, created_at, updated_at) values ($1, 'Sarah Lee', $2, true, 'https://img.test/sarah.png', now(), now())",
      [`ba_${people.sarah.id}`, emailOf("sarah")],
    );
    await pool.query(
      "insert into user_profiles (user_id, display_name, headline, bio) values ($1, $2, 'Bakes bread', 'Twenty years of sourdough')",
      [people.sarah.id, people.sarah.display],
    );
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("read each person with their profile and avatar, and nobody else", async () => {
    const found = await repo.findUsersByIds([people.sarah.id, people.james.id, genId("user")]);
    const sarah = found.find((user) => user.id === people.sarah.id);
    expect(found).toHaveLength(2);
    expect(sarah).toMatchObject({
      email: emailOf("sarah"),
      firstName: "Sarah",
      lastName: "Lee",
      image: "https://img.test/sarah.png",
      displayName: "Chef Sarah",
      headline: "Bakes bread",
      bio: "Twenty years of sourdough",
      imageAssetOrgId: null,
      imageAssetId: null,
    });
    expect(found.find((user) => user.id === people.james.id)).toMatchObject({
      firstName: "James",
      image: null,
      displayName: null,
      headline: null,
      bio: null,
    });
    await expect(repo.findUsersByIds([])).resolves.toEqual([]);
  });

  it("read people by their email whatever its case, and nobody else", async () => {
    const found = await repo.findUsersByEmails([
      emailOf("sarah"),
      emailOf("james"),
      `missing.${run}@example.com`,
    ]);
    expect(found.map((user) => user.id).sort()).toEqual([people.sarah.id, people.james.id].sort());
    await expect(repo.findUsersByEmails([])).resolves.toEqual([]);
    await pool.query("update users set email = upper(email) where id = $1", [people.emma.id]);
    const [emma] = await repo.findUsersByEmails([emailOf("emma")]);
    expect(emma?.id).toBe(people.emma.id);
    await pool.query("update users set email = lower(email) where id = $1", [people.emma.id]);
  });
});
