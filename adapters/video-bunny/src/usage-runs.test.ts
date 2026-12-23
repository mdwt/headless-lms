import { expect, it } from "vitest";
import { BunnyStreamVideoHost } from "./index.js";

const RUNS = 3000;
const PAGE_SIZE = 3;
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

const unusable = [
  () => new Response(null, { status: 500 }),
  () => new Response(null, { status: 400 }),
  () => new Response(null, { status: 404 }),
  () => new Response("<html>"),
  () => Response.json(null),
];
const unusableStatistics = [
  ...unusable,
  () => Response.json({ watchTimeChart: { "30/09/2026": 1 } }),
  () => Response.json({ viewsChart: {} }),
];
const unusableList = [
  ...unusable,
  () => Response.json({ totalItems: 1, items: [null] }),
  () => Response.json({ items: [] }),
];
const shortList = (totalItems: number) => [
  () => Response.json({ totalItems, items: [] }),
  () => Response.json({ totalItems, items: null }),
];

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
  const answered = new Set<string>();
  const waiting = new Map<string, RunCollection>();
  const unlisted = new Set<RunCollection>();
  const dropped = new Set<RunCollection>();
  const pagesOf = ({ guid, videos }: RunCollection) =>
    Array.from(
      { length: Math.max(1, Math.ceil(videos.length / PAGE_SIZE)) },
      (_, i) => `${guid}/${i + 1}`,
    );
  const position = (collection: RunCollection) => orgIds.indexOf(collection.name);
  let elapsed = 0;
  let inFlight = 0;
  let gaveUp = 0;
  let refused = false;
  let ended = false;
  let laterPageLost = false;
  let cutShort = false;

  function checkStart(call: string, collection: RunCollection) {
    const ahead = collections.filter((other) => position(other) < position(collection));
    if (ahead.some((other) => !attempts.has(pagesOf(other)[0]!))) {
      violations.add("a call before the list of an org ahead");
    }
    if ([...waiting.values()].some((other) => ahead.includes(other) && !unlisted.has(other))) {
      violations.add("a call before a waiting call of an org ahead");
    }
    if (dropped.has(collection)) {
      violations.add("a call for a collection whose list failed");
    }
    waiting.delete(call);
    attempts.set(call, 0);
  }

  function queue(calls: string[], collection: RunCollection) {
    for (const call of calls.filter((other) => !attempts.has(other))) {
      waiting.set(call, collection);
    }
  }

  async function answer(input: string | URL | Request): Promise<Response> {
    const url = new URL(String(input));
    const video = url.searchParams.get("videoGuid");
    const listed = url.searchParams.get("collection");
    const collection = collections.find(
      ({ guid, videos }) => guid === listed || videos.some((v) => v.guid === video),
    );
    const page = Number(url.searchParams.get("page"));
    const call = video ?? (listed && `${listed}/${page}`);
    if (ended || refused || gaveUp >= 10 || elapsed >= LAST_START_MS) {
      violations.add("a call after the run stopped");
    }
    if (call !== null && !attempts.has(call)) {
      checkStart(call, collection!);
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
    if (call === null) {
      return Response.json({ totalItems: collections.length, items: collections });
    }
    if (random() < refusalRate) {
      refused = true;
      return new Response(null, { status: random() < 0.5 ? 401 : 403 });
    }
    if (random() < faultRate) {
      const failures = attempts.get(call)! + 1;
      attempts.set(call, failures);
      if (failures === 2) {
        gaveUp += 1;
        if (listed !== null) {
          unlisted.add(collection!);
          void turn()
            .then(turn)
            .then(() => dropped.add(collection!));
          laterPageLost ||= page > 1;
        }
      }
      const total = collection!.videos.length;
      const faults =
        listed === null
          ? unusableStatistics
          : [...unusableList, ...(total > 0 ? shortList(total) : [])];
      const fault = upTo(faults.length);
      if (listed !== null && fault >= unusableList.length) {
        cutShort = true;
      }
      return faults[fault]!();
    }
    answered.add(call);
    if (video !== null) {
      const { seconds } = collection!.videos.find((v) => v.guid === video)!;
      return Response.json({ watchTimeChart: { "2026-09-30": seconds } });
    }
    const items = collection!.videos.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
    const next = pagesOf(collection!).slice(page, page + 1);
    void turn()
      .then(turn)
      .then(() => queue([...next, ...items.map(({ guid }) => guid)], collection!));
    return Response.json({ totalItems: collection!.videos.length, items });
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
    const calls = [...owned.flatMap(pagesOf), ...videos.map(({ guid }) => guid)];
    if (deliveredSeconds !== null && calls.some((call) => !answered.has(call))) {
      violations.add("a figure without every page and video read");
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
      ahead.some((other) => !attempts.has(pagesOf(other)[0]!))
    ) {
      violations.add("a finished org behind one that was not started");
    }
  }
  return {
    violations: [...violations],
    laterPageLost,
    cutShort,
    outcome: refused ? "refused" : gaveUp >= 10 ? "failed" : stopped ? "late" : "complete",
  };
}

it("keeps the limits and the order of the orgs over random runs", async () => {
  const random = randomFrom(20261001);
  const outcomes: Record<string, number> = {};
  const violations: Record<string, number> = {};
  let laterPagesLost = 0;
  let listsCutShort = 0;
  for (let run = 0; run < RUNS; run += 1) {
    const result = await randomRun(random);
    outcomes[result.outcome] = (outcomes[result.outcome] ?? 0) + 1;
    laterPagesLost += result.laterPageLost ? 1 : 0;
    listsCutShort += result.cutShort ? 1 : 0;
    for (const violation of result.violations) {
      violations[violation] = (violations[violation] ?? 0) + 1;
    }
  }

  expect(violations).toEqual({});
  expect(laterPagesLost).toBeGreaterThan(100);
  expect(listsCutShort).toBeGreaterThan(100);
  for (const outcome of ["refused", "failed", "late", "complete"]) {
    expect(outcomes[outcome]).toBeGreaterThan(100);
  }
}, 60_000);
