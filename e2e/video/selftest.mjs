import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import {
  checkFolder,
  checkLifetime,
  checkPlayback,
  control as send,
  videoFiles,
} from "./checks.mjs";
import { FORGERIES, startFake } from "./fake-providers.mjs";
import { MIB, PROVIDERS, buildHost, providerEnv, ticketFrom, uploadInput } from "./mint-ticket.mjs";

const SIZE = 1_503_238_553;
const DURATION = 780;
const SIX_HOURS = 21600;
const AWS_AUTHORIZATION =
  "AWS4-HMAC-SHA256 Credential=test/20261223/eu-west-1/mediaconvert/aws4_request";

const fake = await startFake({ port: Number(process.env.FAKE_PORT ?? 0) });
const inbox = [];
const listener = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  inbox.push({ headers: req.headers, rawBody: Buffer.concat(chunks) });
  res.writeHead(204).end();
});
await new Promise((resolve) => listener.listen(0, "127.0.0.1", resolve));
const inboxUrl = `http://127.0.0.1:${listener.address().port}/notifications`;

const control = (action, body) => send(fake.origin, action, body);

const requests = () => control("requests");

async function newUpload(host, orgId) {
  const input = uploadInput(SIZE, orgId);
  const plan = await host.createUpload(input);
  return { input, plan, video: { orgId: input.orgId, assetId: input.assetId, key: plan.key } };
}

function moved(video, status) {
  return status.key ? { ...video, key: status.key } : video;
}

async function notified(provider, key, forge) {
  await control("notify", { provider, key, to: inboxUrl, forge });
  return inbox.pop();
}

async function checkNotification(host, provider, video) {
  const { key, orgId, assetId } = video;
  const named = await host.notification(await notified(provider, key));
  assert.deepEqual(named, "key" in named ? { key } : { orgId, assetId });
  for (const forge of FORGERIES[provider]) {
    const forged = await notified(provider, key, forge);
    await assert.rejects(host.notification(forged), { reason: "signature" }, `forged: ${forge}`);
  }
}

const PROTOCOLS = {
  cloudflare: { protocol: "tus", create: false, chunkSize: 50 * MIB, expiresInSeconds: SIX_HOURS },
  mux: { protocol: "chunked-put", chunkSize: 16 * MIB, expiresInSeconds: 86400 },
  bunny: { protocol: "tus", create: true, chunkSize: null, expiresInSeconds: 86400 },
  mediaconvert: { protocol: "put", expiresInSeconds: 300 },
};

const TAGS = {
  async cloudflare({ input, video }, env) {
    const { result } = await read(
      `/cloudflare/accounts/${env.CLOUDFLARE_STREAM_ACCOUNT_ID}/stream/${video.key}`,
      { authorization: `Bearer ${env.CLOUDFLARE_STREAM_API_TOKEN}` },
    );
    assert.equal(result.creator, input.orgId);
    assert.equal(result.meta.name, `${input.orgId}/${input.assetId}`);
    assert.equal(result.requireSignedURLs, true);
  },
  async mux({ input, video }, env) {
    const basic = Buffer.from(`${env.MUX_TOKEN_ID}:${env.MUX_TOKEN_SECRET}`).toString("base64");
    const { data } = await read(`/mux/video/v1/assets/${video.key.split(":")[1]}`, {
      authorization: `Basic ${basic}`,
    });
    assert.deepEqual(data.meta, { creator_id: input.orgId, external_id: input.assetId });
    assert.equal(data.passthrough, `${input.orgId}:${input.assetId}`);
    assert.deepEqual(
      data.playback_ids.map(({ policy }) => policy),
      ["signed"],
    );
  },
  async bunny({ input, video }, env) {
    const library = `/bunny/library/${env.BUNNY_STREAM_LIBRARY_ID}`;
    const headers = { accesskey: env.BUNNY_STREAM_API_KEY };
    const stored = await read(`${library}/videos/${video.key}`, headers);
    assert.equal(stored.title, `${input.orgId}/${input.assetId}`);
    const { items } = await read(`${library}/collections?search=${input.orgId}`, headers);
    assert.deepEqual(
      items.map(({ guid, name }) => ({ guid, name })),
      [{ guid: stored.collectionId, name: input.orgId }],
    );
  },
  async mediaconvert({ input, video }) {
    const job = await jobOf(video.key);
    assert.deepEqual(job.userMetadata, { orgId: input.orgId, assetId: input.assetId });
  },
};

async function read(path, headers) {
  const response = await fetch(`${fake.origin}${path}`, { headers });
  assert.equal(response.status, 200, `${path} answered ${response.status}`);
  return response.json();
}

async function lifecycle(provider, env, host) {
  const upload = await newUpload(host);
  const { input, plan } = upload;
  const { protocol, uploadUrl } = ticketFrom(plan);
  const expected = PROTOCOLS[provider];
  assert.ok(uploadUrl.startsWith("http"), `${protocol} ticket has no URL`);
  assert.deepEqual(
    Object.fromEntries(Object.keys(expected).map((name) => [name, plan.upload[name]])),
    expected,
  );
  assert.ok(plan.key.length <= 255, `the key has ${plan.key.length} characters`);

  let { video } = upload;
  assert.deepEqual(await host.uploaded(video), { state: "awaiting-upload" });

  await control("receive", { provider, key: video.key });
  const arrived = await host.uploaded(video);
  assert.equal(arrived.state, "processing");
  video = moved(video, arrived);
  const again = await host.uploaded(video);
  assert.equal(again.state, "processing");
  assert.equal(moved(video, again).key, video.key);
  await TAGS[provider]({ input, video }, env);

  if (provider !== "mux") {
    await control("progress", { provider, key: video.key, percent: 42 });
    assert.deepEqual(await host.status(video), { state: "processing", percent: 42 });
  }

  await control("finish", { provider, key: video.key, durationSeconds: DURATION });
  const ready = await host.status(video);
  assert.equal(ready.state, "ready");
  assert.equal(ready.durationSeconds, DURATION);
  video = moved(video, ready);

  const before = (await requests()).length;
  const link = await host.playback(video.key, { expiresInSeconds: SIX_HOURS });
  assert.equal(link.delivery, "hls");
  assert.equal((await requests()).length, before, "playback made a request");
  const expiresAt = await checkPlayback(fake.origin, { provider, key: video.key, url: link.url });
  checkLifetime(provider, expiresAt, SIX_HOURS);

  await checkNotification(host, provider, video);
  return { video, link };
}

async function removal(provider, host, video, { url }) {
  if (provider === "mediaconvert") {
    await checkFolder(fake.origin, video);
  }
  await host.remove(video.key);
  if (provider === "mediaconvert") {
    assert.equal((await fetch(url)).status, 404);
    assert.deepEqual(await videoFiles(fake.origin, video), [], "files left in the bucket");
  } else {
    const gone = await host.status(video);
    assert.equal(gone.state, "failed");
    assert.equal(gone.stage, "missing");
  }
  await host.remove(video.key);
}

async function failure(provider, host) {
  const { video: created } = await newUpload(host);
  await control("receive", { provider, key: created.key });
  const video = moved(created, await host.uploaded(created));
  const reason = "The file could not be decoded as a video";
  await control("fail", { provider, key: video.key, reason });
  const failed = await host.status(video);
  assert.equal(failed.state, "failed");
  assert.equal(failed.stage, "processing");
  assert.equal(failed.reason, reason);
  if (provider === "cloudflare") {
    assert.equal(failed.code, "ERR_NON_VIDEO");
  }
  await host.remove(video.key);
}

async function abandoned(host) {
  const { video } = await newUpload(host);
  await host.remove(video.key);
  await host.remove(video.key);
}

async function mediaconvertPlayback(env, video, { url }) {
  const status = async (link) => (await fetch(link)).status;

  const { pathname, origin } = new URL(url);
  const [, mount, token, ...path] = pathname.split("/");
  const link = (changed, folder = path) => `${origin}/${[mount, changed, ...folder].join("/")}`;
  assert.equal(await status(link(token)), 200);
  for (const at of [token.indexOf(".") + 5, token.lastIndexOf(".") + 5]) {
    const swapped = token[at] === "A" ? "B" : "A";
    assert.equal(await status(link(token.slice(0, at) + swapped + token.slice(at + 1))), 401);
  }

  const otherFolder = [...path];
  otherFolder[3] = uploadInput(SIZE).assetId;
  assert.equal(await status(link(token, otherFolder)), 401);
  const original = video.key.split("#")[0].split("/");
  assert.equal(await status(link(token, original)), 401);
  assert.equal(await status(`${origin}/${[mount, ...path].join("/")}`), 401);

  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const signed = `${encode({ alg: "HS256", typ: "JWT" })}.${encode({
    exp: Math.floor(Date.now() / 1000) - 1,
    p: `${path.slice(0, -1).join("/")}/`,
  })}`;
  const expired = `${signed}.${createHmac("sha256", env.AWS_MEDIACONVERT_TOKEN_SECRET)
    .update(signed)
    .digest("base64url")}`;
  assert.equal(await status(link(expired)), 401);
}

async function jobOf(key) {
  const { job } = await read(
    `/mediaconvert/2017-08-29/jobs/${encodeURIComponent(key.split("#")[1])}`,
    { authorization: AWS_AUTHORIZATION },
  );
  return job;
}

async function mediaconvertJobs(host) {
  const provider = "mediaconvert";
  const jobsCreated = async () =>
    (await requests()).filter(
      ({ method, path }) => method === "POST" && path === "/mediaconvert/2017-08-29/jobs",
    ).length;
  const start = async (source = { width: 1920, height: 1080 }, video = true) => {
    const { video: created } = await newUpload(host);
    await control("receive", { provider, key: created.key, video });
    await control("probe", source);
    const status = await host.uploaded(created);
    return { video: moved(created, status), status };
  };

  const hd = ["_1080p 1920x1080 5000000", "_720p 1280x720 2800000", "_480p 854x480 1400000"];
  const ladders = [
    [{ width: 1920, height: 1080 }, hd],
    [
      { width: 1920, height: 1080, rotation: 90 },
      ["_1080p 1080x1920 5000000", "_720p 720x1280 2800000", "_480p 480x854 1400000"],
    ],
    [{ width: 5760, height: 1080 }, ["_768p 4096x768", "_720p 3840x720", "_480p 2560x480"]],
    [{ width: 640, height: 360, audio: false }, ["_360p 640x360"]],
    [{ width: 853, height: 480 }, ["_480p 852x480 1400000"]],
    [{ width: 3840, height: 2160 }, hd],
    [{ width: 4096, height: 34 }, ["_34p 4096x34"]],
  ];
  const started = [];
  for (const [source, expected] of ladders) {
    const size = `${source.width}x${source.height}`;
    const { video, status } = await start(source);
    assert.equal(status.state, "processing", `${size} is ${status.state}`);
    const outputs = (await jobOf(video.key)).settings.outputGroups[0].outputs;
    assert.deepEqual(
      outputs.map(({ nameModifier, videoDescription: { width, height, codecSettings } }, index) =>
        [nameModifier, `${width}x${height}`, codecSettings.h264Settings.maxBitrate]
          .slice(0, expected[index]?.split(" ").length)
          .join(" "),
      ),
      expected,
      `the renditions of ${size}`,
    );
    const sound = outputs.map(({ audioDescriptions = [] }) => audioDescriptions.length);
    assert.deepEqual(
      sound,
      expected.map(() => (source.audio === false ? 0 : 1)),
    );
    await control("finish", { provider, key: video.key, durationSeconds: DURATION });
    const { state, reason } = await host.status(video);
    assert.equal(state, "ready", `the job of ${size}: ${reason}`);
    started.push(video);
  }

  const unreadable = await start(undefined, false);
  assert.equal(unreadable.status.state, "processing");
  const [output, ...others] = (await jobOf(unreadable.video.key)).settings.outputGroups[0].outputs;
  assert.equal(others.length, 0);
  assert.equal(output.videoDescription.width, undefined);
  await control("finish", { provider, key: unreadable.video.key, durationSeconds: DURATION });
  const { state, stage, code } = await host.status(unreadable.video);
  assert.deepEqual({ state, stage, code }, { state: "failed", stage: "processing", code: "1010" });
  started.push(unreadable.video);

  const before = await jobsCreated();
  const small = await start({ width: 24, height: 24 });
  assert.equal(small.status.state, "failed");
  assert.equal(small.status.stage, "processing");
  assert.equal(await jobsCreated(), before);

  for (let count = 0; count < 21; count += 1) {
    started.push((await start()).video);
  }
  const created = await jobsCreated();
  const first = started.at(-21);
  const unrecorded = { ...first, key: first.key.split("#")[0] };
  assert.deepEqual(await host.uploaded(unrecorded), { state: "processing", key: first.key });
  assert.equal(await jobsCreated(), created, "a second job was started for one video");

  await Promise.all([small.video, ...started].map(({ key }) => host.remove(key)));
}

async function mediaconvertLimits(env, host, video) {
  const call = async (method, path, body) => {
    const response = await fetch(`${env.AWS_MEDIACONVERT_ENDPOINT}/2017-08-29${path}`, {
      method,
      headers: { authorization: AWS_AUTHORIZATION },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: response.status, body: await response.json() };
  };
  const { role, settings } = await jobOf(video.key);
  const submit = (change) => {
    const job = structuredClone({ clientRequestToken: randomUUID(), role, settings });
    const [group] = job.settings.outputGroups;
    change(job, group.outputs[0], group);
    return call("POST", "/jobs", job);
  };

  const accepted = await submit(() => undefined);
  assert.equal(accepted.status, 201, `the adapter's own job answered ${accepted.body.message}`);
  await call("DELETE", `/jobs/${accepted.body.job.id}`);

  const refused = {
    "a token of 65 characters": (job) => (job.clientRequestToken = "t".repeat(65)),
    "a height of 30": (_, output) => (output.videoDescription.height = 30),
    "a width of 5760": (_, output) => (output.videoDescription.width = 5760),
    "no video codec settings": (_, output) => delete output.videoDescription.codecSettings,
    "no audio codec settings": (_, output) => delete output.audioDescriptions[0].codecSettings,
    "QVBR with no maxBitrate": (_, output) =>
      delete output.videoDescription.codecSettings.h264Settings.maxBitrate,
    "no container": (_, output) => delete output.containerSettings,
    "no nameModifier": (_, output) => delete output.nameModifier,
    "one nameModifier twice": (_, output, group) =>
      (group.outputs[1].nameModifier = output.nameModifier),
    "an unknown field": (_, output) => (output.nothing = {}),
    "an audio selector the input lacks": (job) => delete job.settings.inputs[0].audioSelectors,
    "no segmentLength": (_, output, group) =>
      delete group.outputGroupSettings.hlsGroupSettings.segmentLength,
    "a segmentLength of 60": (_, output, group) =>
      (group.outputGroupSettings.hlsGroupSettings.segmentLength = 60),
    "a manifest written as it encodes": (_, output, group) =>
      (group.outputGroupSettings.hlsGroupSettings.progressiveWriteHlsManifest = "ENABLED"),
    "no progressiveWriteHlsManifest": (_, output, group) =>
      delete group.outputGroupSettings.hlsGroupSettings.progressiveWriteHlsManifest,
    "no videoSelector": (job) => delete job.settings.inputs[0].videoSelector,
    "no rotation": (job) => (job.settings.inputs[0].videoSelector = {}),
    "no audio": (_, output) => delete output.audioDescriptions,
    "one rendition": (_, output, group) => (group.outputs = [output]),
    "no outputs": (_, output, group) => (group.outputs = []),
  };
  for (const [name, change] of Object.entries(refused)) {
    assert.equal((await submit(change)).status, 400, `a job with ${name}`);
  }

  const odd = await submit((_, output) => (output.videoDescription.width = 1919));
  assert.equal(odd.status, 201);
  const key = `${video.key.split("#")[0]}#${odd.body.job.id}`;
  await control("finish", { provider: "mediaconvert", key, durationSeconds: DURATION });
  const { state, code } = await host.status({ ...video, key });
  assert.deepEqual({ state, code }, { state: "failed", code: "1040" });

  assert.equal((await call("GET", "/jobs?maxResults=21")).status, 400);
  assert.equal((await call("GET", "/jobs?maxResults=0")).status, 400);
}

async function muxUploads(env) {
  const granule = 256 * 1024;
  const start = async () => {
    const basic = Buffer.from(`${env.MUX_TOKEN_ID}:${env.MUX_TOKEN_SECRET}`).toString("base64");
    const response = await fetch(`${env.MUX_API_URL}/video/v1/uploads`, {
      method: "POST",
      headers: { authorization: `Basic ${basic}`, "content-type": "application/json" },
      body: JSON.stringify({
        cors_origin: "*",
        new_asset_settings: { playback_policies: ["signed"] },
      }),
    });
    const { data } = await response.json();
    return async (range, bytes) => {
      const answer = await fetch(data.url, {
        method: "PUT",
        headers: { "content-range": range },
        body: Buffer.alloc(bytes),
      });
      return [answer.status, answer.headers.get("range")].filter(Boolean).join(" ");
    };
  };
  const put = await start();
  const total = 3 * granule;
  const chunk = (index, of = total) =>
    put(`bytes ${index * granule}-${(index + 1) * granule - 1}/${of}`, granule);
  assert.equal(await put(`bytes */${total}`, 0), "308");
  assert.equal(await chunk(1), "503", "a first chunk that is not at byte 0");
  assert.equal(await chunk(0), `308 bytes=0-${granule - 1}`);
  assert.equal(await chunk(0), `308 bytes=0-${granule - 1}`, "a chunk that is stored");
  assert.equal(await chunk(2), "503", "a chunk after a gap");
  assert.equal(await chunk(1, 9 * granule), "400", "a total that changes");
  assert.equal(await put("bytes */5", 0), "400", "a status query with a wrong total");
  assert.equal(
    await put(`bytes 0-${2 * granule - 1}/${total}`, 2 * granule),
    `308 bytes=0-${2 * granule - 1}`,
    "a chunk that starts before what is stored and ends after it",
  );
  assert.equal(await chunk(2), "200");
  assert.equal(await chunk(2), "200", "the last chunk again");
  assert.equal(await put(`bytes */${total}`, 0), "200");
  assert.equal(await put("bytes */5", 0), "400", "a wrong total after the end");
  const past = await start();
  assert.equal(await past(`bytes 0-${granule - 1}/100`, granule), "400", "a chunk past its total");
}

let failed = false;
try {
  for (const provider of PROVIDERS) {
    try {
      const env = await providerEnv(fake.origin, provider);
      const host = buildHost(provider, env);
      await host.check?.();
      const { video, link } = await lifecycle(provider, env, host);
      if (provider === "mediaconvert") {
        await mediaconvertPlayback(env, video, link);
        await mediaconvertLimits(env, host, video);
        await mediaconvertJobs(host);
      } else if (provider === "mux") {
        await muxUploads(env);
      }
      await removal(provider, host, video, link);
      await failure(provider, host);
      await abandoned(host);
      console.log(`ok ${provider}`);
    } catch (error) {
      failed = true;
      console.log(`FAIL ${provider}: ${error.stack ?? error}`);
    }
  }
} finally {
  await fake.close();
  listener.closeAllConnections();
  await new Promise((resolve) => listener.close(resolve));
}
process.exitCode = failed ? 1 : 0;
