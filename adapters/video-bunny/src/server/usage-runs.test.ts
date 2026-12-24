import { expect, it } from "vitest";
import { BunnyStreamVideoHost } from "./index.js";

const RUNS = 3000;
const PAGE_SIZE = 3;
const LAST_START_MS = 590_000;
const LAST_RETRY_MS = LAST_START_MS - 1000;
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
  totalSize?: number;
  videos: RunVideo[];
}

interface Listing {
  pass: number;
  page: number;
  counts: Set<number>;
  ids: string[];
  state: "open" | "complete" | "failed";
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
const inconsistentList = (totalItems: number, seen: string[], fresh: string[]) => [
  () => Response.json({ totalItems, items: [] }),
  () => Response.json({ totalItems, items: null }),
  () => Response.json({ totalItems }),
  ...(seen.length > 0
    ? [
        () => Response.json({ totalItems: 0, items: [] }),
        () => Response.json({ totalItems: 0, items: null }),
        () => Response.json({ totalItems, items: [{ guid: seen.at(-1) }] }),
        () => Response.json({ totalItems: totalItems + 1, items: fresh.map((guid) => ({ guid })) }),
      ]
    : []),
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
        const size = random() < 0.05 ? {} : { totalSize: 5 };
        return { guid: `c-${name}-${guids}-${random()}`, name, ...size, videos };
      }),
    ),
  );
  const faultRate = random() < 0.25 ? 0 : random() * 0.6;
  const refusalRate = random() < 0.3 ? 0.01 : 0;
  const slowness = random() < 0.3 ? random() * 60_000 : 0;
  const deletionRate = random() < 0.3 ? 0.05 : 0;
  const inconsistentRate = random() < 0.4 ? random() * 0.3 : 0;

  const violations = new Set<string>();
  const attempts = new Map<string, number>();
  const watched = new Map<string, number>();
  const lost = new Set<string>();
  const waiting = new Map<string, RunCollection>();
  const listings = new Map(
    collections.map((collection): [RunCollection, Listing] => [
      collection,
      { pass: 1, page: 1, counts: new Set(), ids: [], state: "open" },
    ]),
  );
  const nullOrgs = new Set<string>();
  const ownerOf = new Map(
    collections.flatMap((collection) => collection.videos.map(({ guid }) => [guid, collection])),
  );
  const firstPage = ({ guid }: RunCollection) => `${guid}/1/1`;
  const position = (collection: RunCollection) => orgIds.indexOf(collection.name);
  let elapsed = 0;
  let inFlight = 0;
  let gaveUp = 0;
  let refused = false;
  let ended = false;
  let laterPageLost = false;
  let rereads = 0;
  let deletions = 0;

  const later = (then: () => void) => void turn().then(turn).then(then);

  function knownNull(collection: RunCollection) {
    const { state, ids } = listings.get(collection)!;
    return state === "failed" || (state === "complete" && ids.some((guid) => lost.has(guid)));
  }

  function noteNull(collection: RunCollection) {
    if (knownNull(collection)) {
      later(() => nullOrgs.add(collection.name));
    }
  }

  function held(collection: RunCollection) {
    return collections.some(
      (other) =>
        other.name === collection.name &&
        (knownNull(other) ||
          (other === collection && [...lost].some((g) => ownerOf.get(g) === other))),
    );
  }

  function checkStart(call: string, collection: RunCollection, video: boolean) {
    const ahead = collections.filter((other) => position(other) < position(collection));
    if (ahead.some((other) => !attempts.has(firstPage(other)))) {
      violations.add("a call before the list of an org ahead");
    }
    const retries = elapsed < LAST_RETRY_MS;
    if (
      retries &&
      [...waiting].some(([other, c]) => ahead.includes(c) && !(ownerOf.has(other) && held(c)))
    ) {
      violations.add("a call before a waiting call of an org ahead");
    }
    if (video && nullOrgs.has(collection.name)) {
      violations.add("a statistics read for an org whose figure is unknown");
    }
    if (video && attempts.has(call)) {
      violations.add("statistics read twice for one video");
    }
    waiting.delete(call);
    attempts.set(call, 0);
  }

  function queue(calls: string[], collection: RunCollection) {
    for (const call of calls.filter((other) => !attempts.has(other))) {
      waiting.set(call, collection);
    }
  }

  function dropWaiting(collection: RunCollection) {
    for (const [call, owner] of waiting) {
      if (owner === collection) {
        waiting.delete(call);
      }
    }
  }

  function failList(collection: RunCollection, listing: Listing) {
    gaveUp += 1;
    listing.state = "failed";
    laterPageLost ||= listing.page > 1;
    dropWaiting(collection);
    noteNull(collection);
  }

  async function notePage(answer: Response, collection: RunCollection, listing: Listing) {
    const { totalItems, items } = (await answer.clone().json()) as {
      totalItems: number;
      items?: { guid: string }[] | null;
    };
    const { pass } = listing;
    const guids = (items ?? []).map(({ guid }) => guid);
    listing.counts.add(totalItems);
    listing.ids.push(...guids);
    const distinct = new Set(listing.ids).size;
    if (
      listing.counts.size > 1 ||
      distinct < listing.ids.length ||
      distinct > totalItems ||
      (guids.length === 0 && distinct < totalItems)
    ) {
      if (pass === 2) {
        failList(collection, listing);
        return;
      }
      rereads += 1;
      dropWaiting(collection);
      Object.assign(listing, { pass: 2, page: 1, counts: new Set(), ids: [] });
      later(() => queue([`${collection.guid}/2/1`], collection));
      return;
    }
    listing.page += 1;
    const next = distinct < totalItems ? [`${collection.guid}/${pass}/${listing.page}`] : [];
    if (next.length === 0) {
      listing.state = "complete";
      noteNull(collection);
    }
    later(() => {
      if (listing.pass === pass && listing.state !== "failed") {
        queue([...next, ...guids], collection);
      }
    });
  }

  async function answer(input: string | URL | Request): Promise<Response> {
    const url = new URL(String(input));
    const video = url.searchParams.get("videoGuid");
    const listed = url.searchParams.get("collection");
    const collection = video
      ? ownerOf.get(video)!
      : collections.find(({ guid }) => guid === listed)!;
    const listing = listings.get(collection)!;
    const page = Number(url.searchParams.get("page"));
    const call = video ?? (listed && `${listed}/${listing.pass}/${page}`);
    if (ended || refused || gaveUp >= 10 || elapsed >= LAST_START_MS) {
      violations.add("a call after the run stopped");
    }
    if (listed !== null && (page !== listing.page || listing.state !== "open")) {
      violations.add("a page out of turn");
    }
    if (call !== null && !(attempts.get(call)! > 0)) {
      checkStart(call, collection, video !== null);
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
    const { videos } = collection;
    if (random() < deletionRate && videos.length > 0) {
      deletions += 1;
      videos.splice(upTo(videos.length), 1);
    }
    const found = videos.find(({ guid }) => guid === video);
    if (random() < faultRate || (video !== null && !found)) {
      const failures = attempts.get(call)! + 1;
      attempts.set(call, failures);
      if (failures === 2 && video === null) {
        failList(collection, listing);
      } else if (failures === 2) {
        gaveUp += 1;
        lost.add(call);
        noteNull(collection);
      }
      const faults = video === null ? unusableList : unusableStatistics;
      return faults[upTo(faults.length)]!();
    }
    if (found) {
      watched.set(found.guid, found.seconds);
      return Response.json({ watchTimeChart: { "2026-09-30": found.seconds } });
    }
    const items = videos.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
    const faults = inconsistentList(
      videos.length,
      listing.ids,
      items.map(({ guid }) => guid),
    );
    const response =
      videos.length > 0 && random() < inconsistentRate
        ? faults[upTo(faults.length)]!()
        : Response.json({ totalItems: videos.length, items });
    await notePage(response, collection, listing);
    return response;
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
    const lists = owned.map((collection) => listings.get(collection)!);
    const ids = lists.flatMap((listing) => listing.ids);
    const sum = ids.reduce((total, guid) => total + (watched.get(guid) ?? 0), 0);
    const whole =
      lists.every(({ state }) => state === "complete") && ids.every((guid) => watched.has(guid));
    const expected = whole && (ids.length === 0 || sum > 0) ? sum : null;
    const sized = owned.every(({ totalSize }) => totalSize !== undefined);
    const unlisted = lists.some(({ state }) => state === "failed");
    if (deliveredSeconds !== null && !whole) {
      violations.add("a figure without a whole list and every video read");
    }
    if (deliveredSeconds !== null && deliveredSeconds !== sum) {
      violations.add("a partial sum");
    }
    if (whole && deliveredSeconds !== expected) {
      violations.add("no figure although everything was read");
    }
    if (storedBytes !== (sized && !unlisted ? owned.length * 5 : null)) {
      violations.add("wrong stored bytes");
    }
    if (complete && !whole) {
      violations.add("an unread org in a run that read everything");
    }
    const ahead = collections.filter((other) => position(other) < orgIds.indexOf(orgId));
    if (
      owned.length > 0 &&
      deliveredSeconds !== null &&
      ahead.some((other) => !attempts.has(firstPage(other)))
    ) {
      violations.add("a finished org behind one that was not started");
    }
  }
  return {
    violations: [...violations],
    laterPageLost,
    rereads,
    deletions,
    outcome: refused ? "refused" : gaveUp >= 10 ? "failed" : stopped ? "late" : "complete",
  };
}

it("keeps the limits and the order of the orgs over random runs", async () => {
  const random = randomFrom(20261001);
  const outcomes: Record<string, number> = {};
  const violations: Record<string, number> = {};
  let laterPagesLost = 0;
  let rereads = 0;
  let deletions = 0;
  for (let run = 0; run < RUNS; run += 1) {
    const result = await randomRun(random);
    outcomes[result.outcome] = (outcomes[result.outcome] ?? 0) + 1;
    laterPagesLost += result.laterPageLost ? 1 : 0;
    rereads += result.rereads;
    deletions += result.deletions;
    for (const violation of result.violations) {
      violations[violation] = (violations[violation] ?? 0) + 1;
    }
  }

  expect(violations).toEqual({});
  expect(laterPagesLost).toBeGreaterThan(100);
  expect(rereads).toBeGreaterThan(100);
  expect(deletions).toBeGreaterThan(100);
  for (const outcome of ["refused", "failed", "late", "complete"]) {
    expect(outcomes[outcome]).toBeGreaterThan(40);
  }
}, 60_000);
