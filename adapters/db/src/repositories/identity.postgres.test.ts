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

  const ids = () => Object.values(people).map((person) => person.id);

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

  it("search the given people by first name, last name, full name, display name or email", async () => {
    const search = (term: string) => repo.findUserIds({ ids: ids(), search: term });
    await expect(search("emm")).resolves.toEqual([people.emma.id]);
    await expect(search("BROWN")).resolves.toEqual([people.james.id]);
    await expect(search("sarah lee")).resolves.toEqual([people.sarah.id]);
    await expect(search("chef")).resolves.toEqual([people.sarah.id]);
    await expect(search(`nobody.${run}`)).resolves.toEqual([people.nobody.id]);
    await expect(repo.findUserIds({ ids: [people.james.id], search: "emma" })).resolves.toEqual([]);
  });

  it("match '_', '%' and '\\' in a search literally, never as wildcards", async () => {
    const literal = {
      underscore: genId("user"),
      letter: genId("user"),
      percent: genId("user"),
      digits: genId("user"),
      slash: genId("user"),
    };
    const rows: [string, string, string][] = [
      [literal.underscore, "Ann_Lee", "literal-underscore"],
      [literal.letter, "AnnxLee", "literal-letter"],
      [literal.percent, "100% Joy", "literal-percent"],
      [literal.digits, "1000 Joy", "literal-digits"],
      [literal.slash, "Back\\slash", "literal-slash"],
    ];
    for (const [id, first, name] of rows) {
      await pool.query(
        "insert into users (id, external_id, email, first_name) values ($1, $2, $3, $4)",
        [id, `ba_${id}`, emailOf(name), first],
      );
    }
    const all = Object.values(literal);
    const search = (term: string) => repo.findUserIds({ ids: all, search: term });

    await expect(search("n_L")).resolves.toEqual([literal.underscore]);
    await expect(search("0%")).resolves.toEqual([literal.percent]);
    await expect(search("%")).resolves.toEqual([literal.percent]);
    await expect(search("_")).resolves.toEqual([literal.underscore]);
    await expect(search("k\\s")).resolves.toEqual([literal.slash]);
    await expect(search("ack")).resolves.toEqual([literal.slash]);
  });

  it("sort by first name, last name, email or the shown name, unnamed people last both ways", async () => {
    const sorted = (sort: Parameters<typeof repo.findUserIds>[0]["sort"]) =>
      repo.findUserIds({ ids: ids(), sort });
    const { sarah, james, emma, nobody } = people;
    await expect(sorted("firstName")).resolves.toEqual([emma.id, james.id, sarah.id, nobody.id]);
    await expect(sorted("-firstName")).resolves.toEqual([sarah.id, james.id, emma.id, nobody.id]);
    await expect(sorted("lastName")).resolves.toEqual([emma.id, james.id, sarah.id, nobody.id]);
    await expect(sorted("email")).resolves.toEqual([emma.id, james.id, nobody.id, sarah.id]);
    await expect(sorted("displayName")).resolves.toEqual([sarah.id, emma.id, james.id, nobody.id]);
  });
});
