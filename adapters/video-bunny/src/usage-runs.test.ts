import { expect, it } from "vitest";
import { BunnyStreamVideoHost } from "./index.js";

const RUNS = 3000;
const LAST_START_MS = 590_000;
const CONFIG = {
  libraryId: "1234",
  apiKey: "api-key",
  cdnHostname: "vz-abc123.b-cdn.net",
  tokenKey: "token-key",
};
const period = {
  from: new Date("2026-09-30T00:00:00.000Z"),
  to: new Date("2026-10-01T00:00:00.000Z"),
};

interface RunVideo {
  guid: string;
  seconds: number;
}

interface RunCollection {
  guid: string;
  name: string;
  totalSize: number;
  videos: RunVideo[];
}

function randomFrom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
    return state / 0x80000000;
  };
}

const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

async function randomRun(random: () => number) {
  const upTo = (count: number) => Math.floor(random() * count);
  const shuffled = <T>(items: T[]) =>
    items
      .map((item) => ({ item, at: random() }))
      .sort((a, b) => a.at - b.at)
      .map(({ item }) => item);

  let guids = 0;
  const orgIds = shuffled(Array.from({ length: 1 + upTo(8) }, (_, i) => `org_${i}`));
  const collections = shuffled(
    orgIds.flatMap((name) =>
      Array.from({ length: [0, 1, 1, 1, 1, 2][upTo(6)]! }, (): RunCollection => {
        const videos = Array.from({ length: upTo(15) }, () => {
          guids += 1;
          return { guid: `g${guids}`, seconds: upTo(4) };
        });
        return { guid: `c-${name}-${guids}-${random()}`, name, totalSize: 5, videos };
      }),
    ),
  );
  const faultRate = random() < 0.25 ? 0 : random() * 0.6;
  const refusalRate = random() < 0.3 ? 0.01 : 0;
  const slowness = random() < 0.3 ? random() * 60_000 : 0;

  const violations = new Set<string>();
  const attempts = new Map<string, number>();
  const known = new Set<RunCollection>();
  const position = (collection: RunCollection) => orgIds.indexOf(collection.name);
  let elapsed = 0;
  let inFlight = 0;
  let gaveUp = 0;
  let refused = false;
  let ended = false;

  function checkStart(guid: string, collection: RunCollection) {
    const ahead = collections.filter((other) => position(other) < position(collection));
    if (ahead.some((other) => !attempts.has(other.guid))) {
      violations.add("a call before the list of an org ahead");
    }
    if (ahead.some((o) => known.has(o) && o.videos.some((video) => !attempts.has(video.guid)))) {
      violations.add("a call before a waiting read of an org ahead");
    }
    attempts.set(guid, 0);
  }

  async function answer(input: string | URL | Request): Promise<Response> {
    const url = new URL(String(input));
    const video = url.searchParams.get("videoGuid");
    const guid = video ?? url.searchParams.get("collection");
    const collection = collections.find(
      (other) => other.guid === guid || other.videos.some((v) => v.guid === guid),
    );
    if (ended || refused || gaveUp >= 10 || elapsed >= LAST_START_MS) {
      violations.add("a call after the run stopped");
    }
    if (guid !== null && !attempts.has(guid)) {
      checkStart(guid, collection!);
    }
    inFlight += 1;
    if (inFlight > 5) {
      violations.add("more than five calls in flight");
    }
    for (let turns = 1 + upTo(4); turns > 0; turns -= 1) {
      await turn();
    }
    elapsed += random() * slowness;
    inFlight -= 1;
    if (guid === null) {
      return Response.json({ totalItems: collections.length, items: collections });
    }
    if (random() < refusalRate) {
      refused = true;
      return new Response(null, { status: 403 });
    }
    if (random() < faultRate) {
      const failures = attempts.get(guid)! + 1;
      attempts.set(guid, failures);
      gaveUp += failures === 2 ? 1 : 0;
      return new Response(null, { status: 500 });
    }
    if (video !== null) {
      const { seconds } = collection!.videos.find((v) => v.guid === video)!;
      return Response.json({ watchTimeChart: { "2026-09-30": seconds } });
    }
    void turn()
      .then(turn)
      .then(() => known.add(collection!));
    return Response.json({ totalItems: collection!.videos.length, items: collection!.videos });
  }

  const host = new BunnyStreamVideoHost(CONFIG, {
    now: () => new Date(elapsed),
    sleep: async (ms) => {
      elapsed += ms;
    },
    fetch: answer as typeof fetch,
  });
  const usage = await host.usage({ orgIds, ...period }).catch((error: unknown) => {
    if (!refused) {
      throw error;
    }
    return undefined;
  });
  ended = true;
  await turn();

  if (refused && usage) {
    violations.add("a refusal that did not fail the call");
  }
  if (gaveUp > 10) {
    violations.add("more than ten failed reads");
  }
  const stopped = gaveUp >= 10 || elapsed >= LAST_START_MS - 5000;
  const complete = gaveUp === 0 && !stopped;
  for (const orgId of usage ? orgIds : []) {
    const { deliveredSeconds, storedBytes } = usage![orgId]!;
    const owned = collections.filter(({ name }) => name === orgId);
    const videos = owned.flatMap((collection) => collection.videos);
    const watched = videos.reduce((sum, { seconds }) => sum + seconds, 0);
    const bytes = owned.length * 5;
    const expected = videos.length > 0 && watched === 0 ? null : watched;
    if (deliveredSeconds !== null && deliveredSeconds !== watched) {
      violations.add("a partial sum");
    }
    if (storedBytes !== null && storedBytes !== bytes) {
      violations.add("wrong stored bytes");
    }
    if (complete && (deliveredSeconds !== expected || storedBytes !== bytes)) {
      violations.add("a missing figure in a run that read everything");
    }
    const ahead = collections.filter((other) => position(other) < orgIds.indexOf(orgId));
    if (
      owned.length > 0 &&
      deliveredSeconds !== null &&
      ahead.some((other) => !attempts.has(other.guid))
    ) {
      violations.add("a finished org behind one that was not started");
    }
  }
  return {
    violations: [...violations],
    outcome: refused ? "refused" : gaveUp >= 10 ? "failed" : stopped ? "late" : "complete",
  };
}

it("keeps the limits and the order of the orgs over random runs", async () => {
  const random = randomFrom(20261001);
  const outcomes: Record<string, number> = {};
  const violations: Record<string, number> = {};
  for (let run = 0; run < RUNS; run += 1) {
    const result = await randomRun(random);
    outcomes[result.outcome] = (outcomes[result.outcome] ?? 0) + 1;
    for (const violation of result.violations) {
      violations[violation] = (violations[violation] ?? 0) + 1;
    }
  }

  expect(violations).toEqual({});
  for (const outcome of ["refused", "failed", "late", "complete"]) {
    expect(outcomes[outcome]).toBeGreaterThan(100);
  }
}, 60_000);
