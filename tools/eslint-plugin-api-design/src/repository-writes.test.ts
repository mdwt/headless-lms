import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { READS, WRITES, NO_EVENT, repositoryMethodNames } = require("./repository-writes.cjs") as {
  READS: Set<string>;
  WRITES: Set<string>;
  NO_EVENT: Set<string>;
  repositoryMethodNames: (coreSrc: string) => Set<string>;
};

const coreSrc = fileURLToPath(new URL("../../../packages/core/src/", import.meta.url));

describe("repository write classification", () => {
  it("names every repository port method as a read or a write", () => {
    const ports = repositoryMethodNames(coreSrc);
    const classified = new Set([...READS, ...WRITES]);
    const missing = [...ports].filter((name) => !classified.has(name)).sort();
    const extra = [...classified].filter((name) => !ports.has(name)).sort();
    const both = [...READS].filter((name) => WRITES.has(name)).sort();
    expect({ missing, extra, both }).toEqual({ missing: [], extra: [], both: [] });
  });

  it("allows only the writes that raise no outbox event", () => {
    expect([...NO_EVENT].sort()).toEqual([
      "bookmarkPost",
      "claimDelivery",
      "patchSettings",
      "unbookmarkPost",
    ]);
    for (const name of NO_EVENT) {
      expect(WRITES.has(name)).toBe(true);
    }
    const eslintrc = readFileSync(
      fileURLToPath(new URL("../../../.eslintrc.cjs", import.meta.url)),
      "utf8",
    );
    const allow = eslintrc.match(
      /"api-design\/write-in-unit-of-work": \[\s*"error",\s*\{ allow: \[([^\]]+)\]/,
    );
    const listed = [...allow![1].matchAll(/"([^"]+)"/g)].map((match) => match[1]).sort();
    expect(listed).toEqual([...NO_EVENT].sort());
  });
});
