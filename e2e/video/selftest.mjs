import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createServer } from "node:http";
import { startFake } from "./fake-providers.mjs";
import {
  MIB,
  PROVIDERS,
  buildHost,
  providerEnv,
  storageConfig,
  ticketFrom,
  uploadInput,
} from "./mint-ticket.mjs";

const SIZE = 1_503_238_553;
const DURATION = 780;
const SIX_HOURS = 21600;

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

async function control(action, body) {
  const response = await fetch(`${fake.origin}/_fake/${action}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  assert.ok(response.ok, `${action} answered ${response.status}: ${text}`);
  return text ? JSON.parse(text) : null;
}

async function requests() {
  return (await fetch(`${fake.origin}/_fake/requests`)).json();
}

async function newUpload(host, orgId) {
  const input = uploadInput(SIZE, orgId);
  const plan = await host.createUpload(input);
  return { input, plan, video: { orgId: input.orgId, assetId: input.assetId, key: plan.key } };
}

function moved(video, status) {
  return status.key ? { ...video, key: status.key } : video;
}

async function notified(provider, key) {
  await control("notify", { provider, key, to: inboxUrl });
  return inbox.pop();
}

async function checkNotification(host, provider, video) {
  const request = await notified(provider, video.key);
  const named = await host.notification(request);
  const byKey = "key" in named;
  assert.deepEqual(
    named,
    byKey ? { key: video.key } : { orgId: video.orgId, assetId: video.assetId },
  );
  const rawBody = Buffer.from(request.rawBody);
  rawBody[rawBody.length - 2] ^= 1;
  await assert.rejects(host.notification({ ...request, rawBody }), { reason: "signature" });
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
    const { job } = await read(
      `/mediaconvert/2017-08-29/jobs/${encodeURIComponent(video.key.split("#")[1])}`,
      {
        authorization:
          "AWS4-HMAC-SHA256 Credential=test/20261223/eu-west-1/mediaconvert/aws4_request",
      },
    );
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
  assert.ok(link.url.startsWith("http"));
  assert.equal((await requests()).length, before, "playback made a request");

  if (host.notification) {
    if (provider === "mediaconvert") {
      const request = await notified(provider, video.key);
      const { orgId, assetId } = video;
      assert.deepEqual(await host.notification(request), { orgId, assetId });
      request.headers["x-video-events-key"] = "another-key";
      await assert.rejects(host.notification(request), { reason: "signature" });
    } else {
      await checkNotification(host, provider, video);
    }
  }
  return { video, link };
}

async function removal(provider, host, video, { url }) {
  await host.remove(video.key);
  if (provider === "mediaconvert") {
    assert.equal((await fetch(url)).status, 404);
    const original = await read(`/_fake/uploads/${provider}/${encodeURIComponent(video.key)}`);
    assert.equal(original.complete, false);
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
  await host.remove(video.key);
}

async function abandoned(host) {
  const { video } = await newUpload(host);
  await host.remove(video.key);
  await host.remove(video.key);
}

function uris(playlist) {
  return playlist.split(/\r?\n/).filter((line) => line && !line.startsWith("#"));
}

async function play(url) {
  const manifest = await fetch(url);
  assert.equal(manifest.status, 200, `the manifest answered ${manifest.status}`);
  assert.equal(manifest.headers.get("access-control-allow-origin"), "*");
  const [rendition] = uris(await manifest.text());
  assert.match(rendition, /\.m3u8$/);
  const renditionUrl = new URL(rendition, url);
  const playlist = await fetch(renditionUrl);
  assert.equal(playlist.status, 200, `the rendition answered ${playlist.status}`);
  const [segment] = uris(await playlist.text());
  const media = await fetch(new URL(segment, renditionUrl));
  assert.equal(media.status, 200, `the segment answered ${media.status}`);
  const bytes = Buffer.from(await media.arrayBuffer());
  assert.equal(bytes[0], 0x47, "the segment is not an MPEG transport stream");
}

async function mediaconvertPlayback(env, video, { url }) {
  const status = async (link) => (await fetch(link)).status;
  await play(url);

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

async function mediaconvertJobs(host) {
  const provider = "mediaconvert";
  const jobsCreated = async () =>
    (await requests()).filter(
      ({ method, path }) => method === "POST" && path === "/mediaconvert/2017-08-29/jobs",
    ).length;
  const start = async (source = { width: 1920, height: 1080 }) => {
    const { video } = await newUpload(host);
    await control("receive", { provider, key: video.key });
    await control("probe", source);
    return { video, status: await host.uploaded(video) };
  };

  const sources = [
    { width: 1920, height: 1080 },
    { width: 1920, height: 1080, rotation: 90 },
    { width: 5760, height: 1080 },
    { width: 640, height: 360, audio: false },
    { width: 853, height: 480 },
    { width: 3840, height: 2160 },
    { width: 4096, height: 34 },
  ];
  const started = [];
  for (const source of sources) {
    const { video, status } = await start(source);
    assert.equal(status.state, "processing", `${source.width}x${source.height} is ${status.state}`);
    started.push(moved(video, status));
  }

  const before = await jobsCreated();
  const small = await start({ width: 24, height: 24 });
  assert.equal(small.status.state, "failed");
  assert.equal(small.status.stage, "processing");
  assert.equal(await jobsCreated(), before);

  for (let count = 0; count < 21; count += 1) {
    const { video, status } = await start();
    started.push(moved(video, status));
  }
  const created = await jobsCreated();
  const [first] = started;
  const unrecorded = { ...first, key: first.key.split("#")[0] };
  assert.deepEqual(await host.uploaded(unrecorded), { state: "processing", key: first.key });
  assert.equal(await jobsCreated(), created, "a second job was started for one video");

  await Promise.all([small.video, ...started].map(({ key }) => host.remove(key)));
}

async function mediaconvertLimits(env) {
  const call = async (method, path, body) => {
    const response = await fetch(`${env.AWS_MEDIACONVERT_ENDPOINT}/2017-08-29${path}`, {
      method,
      headers: {
        authorization:
          "AWS4-HMAC-SHA256 Credential=test/20261223/eu-west-1/mediaconvert/aws4_request",
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return response.status;
  };
  const job = (token, width, height) => ({
    clientRequestToken: token,
    role: env.AWS_MEDIACONVERT_ROLE_ARN,
    settings: {
      inputs: [{ fileInput: `s3://${storageConfig().bucket}/org/none/video/none/none.mp4` }],
      outputGroups: [
        {
          outputGroupSettings: {
            type: "HLS_GROUP_SETTINGS",
            hlsGroupSettings: { destination: `s3://${storageConfig().bucket}/none/index` },
          },
          outputs: [{ videoDescription: { width, height } }],
        },
      ],
    },
  });
  assert.equal(await call("POST", "/jobs", job("t".repeat(65), 1280, 720)), 400);
  assert.equal(await call("POST", "/jobs", job("t", 1280, 30)), 400);
  assert.equal(await call("POST", "/jobs", job("t", 5760, 1080)), 400);
  assert.equal(await call("GET", "/jobs?maxResults=21"), 400);
  assert.equal(await call("GET", "/jobs?maxResults=0"), 400);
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
        await mediaconvertLimits(env);
        await mediaconvertJobs(host);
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
