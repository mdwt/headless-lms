import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import { checkFolder, checkLifetime, checkPlayback, control, videoFiles } from "./checks.mjs";
import { FORGERIES } from "./fake-providers.mjs";
import { FILENAME, MIB, PROVIDERS, fakeOrigin, providerEnv } from "./mint-ticket.mjs";

const HOST = process.env.VIDEO_HOST ?? "";
const API = (process.env.E2E_API_URL ?? "http://localhost:8000").replace(/\/+$/, "");
const SEED_FILE = process.env.E2E_SEED_FILE ?? "e2e/.seed.json";
const SESSION = process.env.E2E_BROWSER_SESSION ?? `video-api-${process.pid}`;
const FINISH_VIA = process.env.E2E_FINISH_VIA ?? "notify";
const SIZE = Number(process.env.E2E_UPLOAD_SIZE ?? 20 * MIB);
const LINK_SECONDS = Number(process.env.DELIVERY_URL_EXPIRY ?? 21600);
const DURATION = 780;
const REFRESH_WAIT_MS = 240_000;

assert.ok(PROVIDERS.includes(HOST), `set VIDEO_HOST to one of ${PROVIDERS.join(", ")}`);
assert.ok(["notify", "job"].includes(FINISH_VIA), "set E2E_FINISH_VIA to notify or job");

const FAKE = fakeOrigin();
const HARNESS = FAKE.replace("//localhost", "//127.0.0.1");
const env = await providerEnv(FAKE, HOST);
const { apiKey, course } = JSON.parse(await readFile(SEED_FILE, "utf8"));
assert.ok(apiKey && course?.id, `${SEED_FILE} holds no API key or course`);
const keepsAFile = HOST === "mediaconvert";
const execute = promisify(execFile);
const leftovers = [];
const interrupted = new AbortController();

async function request(method, path, body) {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: {
      "x-api-key": apiKey,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, text, json: /^[{[]/.test(text) ? JSON.parse(text) : null };
}

async function call(method, path, body) {
  interrupted.signal.throwIfAborted();
  return request(method, path, body);
}

async function ok(status, method, path, body) {
  const answer = await call(method, path, body);
  assert.equal(
    answer.status,
    status,
    `${method} ${path} answered ${answer.status}: ${answer.text}`,
  );
  return answer.json;
}

const fake = (path, body) => control(FAKE, path, body);

async function browser(...args) {
  const { stdout } = await execute("agent-browser", ["--session", SESSION, ...args], {
    env: { AGENT_BROWSER_DEFAULT_TIMEOUT: "60000", ...process.env },
    signal: interrupted.signal,
  });
  return stdout;
}

async function closeBrowser() {
  await execute("agent-browser", ["--session", SESSION, "close"]).catch(() => undefined);
}

for (const [signal, code] of [
  ["SIGINT", 130],
  ["SIGTERM", 143],
]) {
  process.on(signal, () => {
    process.exitCode = code;
    interrupted.abort();
  });
}

async function until(what, timeoutMs, probe) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const found = await probe();
    if (found) {
      return found;
    }
    assert.ok(Date.now() < deadline, `waited ${timeoutMs / 1000} s for ${what}`);
    await sleep(500, undefined, { signal: interrupted.signal });
  }
}

async function step(name, action) {
  try {
    const result = await action();
    console.log(`PASS ${HOST}: ${name}`);
    return result;
  } catch (error) {
    if (!interrupted.signal.aborted) {
      console.log(`FAIL ${HOST}: ${name}\n${error.stack ?? error}`);
    }
    throw error;
  }
}

async function providerKey(asset) {
  const tag = `${asset.orgId}/${asset.id}`;
  const entries = await fake(`requests?provider=${HOST}`);
  const found = entries.findLast((entry) => entry.tag === tag && entry.key);
  assert.ok(found, `the fake holds no request about ${tag}`);
  return found.key;
}

function checkTicket(ticket) {
  const instructions = {
    cloudflare: { protocol: "tus", create: false, headers: {}, metadata: {}, chunkSize: 50 * MIB },
    mux: { protocol: "chunked-put", chunkSize: 16 * MIB },
    bunny: { protocol: "tus", create: true, chunkSize: null },
    mediaconvert: { protocol: "put", method: "PUT" },
  }[HOST];
  for (const [name, value] of Object.entries(instructions)) {
    assert.deepEqual(ticket[name], value, `the ticket's ${name}`);
  }
  const uploadsTo = {
    cloudflare: `${FAKE}/cloudflare/tus/`,
    mux: `${FAKE}/mux/upload/`,
    bunny: `${FAKE}/bunny/tusupload`,
    mediaconvert: "http",
  }[HOST];
  assert.ok(ticket.uploadUrl.startsWith(uploadsTo), `the ticket uploads to ${ticket.uploadUrl}`);
  assert.ok(ticket.expiresInSeconds > 0);
  if (HOST === "bunny") {
    assert.deepEqual(Object.keys(ticket.headers).sort(), [
      "AuthorizationExpire",
      "AuthorizationSignature",
      "LibraryId",
      "VideoId",
    ]);
    assert.equal(ticket.metadata.filetype, "video/mp4");
    assert.equal(ticket.metadata.title, `${ticket.asset.orgId}/${ticket.asset.id}`);
  }
  assert.equal(ticket.asset.host, HOST);
  assert.equal(ticket.asset.status, "pending");
}

async function checkLink(url, asset) {
  if (HOST === "mediaconvert") {
    const folder = `/org/${asset.orgId}/video/${asset.id}/hls/index.m3u8`;
    assert.ok(url.startsWith(`${FAKE}/v/`) && url.endsWith(folder), `the link is ${url}`);
  }
  const key = await providerKey(asset);
  const expiresAt = await checkPlayback(FAKE, { provider: HOST, key, url });
  checkLifetime(HOST, expiresAt, LINK_SECONDS);
}

function deleteOf(key) {
  const path = {
    cloudflare: () => `/cloudflare/accounts/${env.CLOUDFLARE_STREAM_ACCOUNT_ID}/stream/${key}`,
    mux: () => `/mux/video/v1/assets/${key.split(":")[1]}`,
    bunny: () => `/bunny/library/${env.BUNNY_STREAM_LIBRARY_ID}/videos/${key}`,
    mediaconvert: () => `/mediaconvert/2017-08-29/jobs/${key.split("#")[1]}`,
  }[HOST]();
  return (entry) => entry.method === "DELETE" && entry.path === path && entry.status !== null;
}

async function newVideo() {
  const ticket = await ok(201, "POST", "/api/assets", {
    filename: FILENAME,
    contentType: "video/mp4",
    size: SIZE,
    contentId: course.id,
  });
  leftovers.push(`/api/assets/${ticket.asset.id}`);
  return ticket;
}

const uploadKey = (asset) =>
  HOST === "mediaconvert" ? `org/${asset.orgId}/video/${asset.id}/${FILENAME}` : providerKey(asset);

async function notify(key, forge) {
  const to = `${API}/api/video-hosts/${HOST}/notifications`;
  const answer = await fake("notify", { provider: HOST, key, to, forge });
  const expected = forge ? 401 : 204;
  assert.equal(
    answer.status,
    expected,
    `the API answered ${answer.status} to a notification ${forge ? `forged as ${forge}` : "with the right signature"}: ${answer.body}`,
  );
}

async function deleteAsset(asset) {
  const key = await providerKey(asset);
  await ok(204, "DELETE", `/api/assets/${asset.id}`);
  const sent = await until("the provider's delete", 10_000, async () =>
    (await fake(`requests?provider=${HOST}`)).find(deleteOf(key)),
  );
  const expected = { cloudflare: 200, mux: 204, bunny: 200, mediaconvert: 409 }[HOST];
  assert.equal(sent.status, expected);
  if (keepsAFile) {
    const video = { orgId: asset.orgId, assetId: asset.id };
    assert.deepEqual(await videoFiles(FAKE, video), [], "files left in the bucket");
  }
  await ok(404, "GET", `/api/assets/${asset.id}`);
}

async function lessonWith(module, asset, title) {
  const added = await ok(200, "POST", `/api/modules/${module.id}/activities`, {
    settings: { title, published: true },
    assetIds: [asset.id],
  });
  const lessons = added.find((each) => each.id === module.id).activities;
  return lessons.find((each) => each.title === title).id;
}

async function lessonVideo(lesson, asset) {
  const { files } = await ok(200, "GET", `/api/activities/${lesson}`);
  assert.deepEqual(
    files.map(({ assetId }) => assetId),
    [asset.id],
  );
  const { status, url, delivery } = files[0];
  return { status, url, delivery };
}

async function failedVideo(module) {
  const reason = "The file could not be decoded as a video";
  const { asset, key } = await step("a second video starts processing", async () => {
    const { asset } = await newVideo();
    await fake("receive", { provider: HOST, key: await uploadKey(asset) });
    const confirmed = await ok(200, "POST", `/api/assets/${asset.id}/confirm`);
    assert.equal(confirmed.status, "processing");
    return { asset, key: await providerKey(asset) };
  });
  const read = () => ok(200, "GET", `/api/assets/${asset.id}`);
  const lesson = await lessonWith(module, asset, `A video that fails on ${HOST}`);

  await step("a forged notification gets 401 and changes nothing", async () => {
    await fake("fail", { provider: HOST, key, reason });
    for (const forge of FORGERIES[HOST]) {
      await notify(key, forge);
      assert.equal((await read()).status, "processing");
    }
  });

  await step("a failed encode shows as failed with its reason", async () => {
    if (FINISH_VIA === "notify") {
      await notify(key);
    } else {
      await until("the refresh job", REFRESH_WAIT_MS, async () => {
        const { status } = await read();
        return status !== "processing";
      });
    }
    const { status, failureReason, url, downloadUrl } = await read();
    assert.deepEqual(
      { status, failureReason, url, downloadUrl },
      { status: "failed", failureReason: reason, url: null, downloadUrl: null },
    );
  });

  await step("its lesson lists it as failed, without a link", async () => {
    assert.deepEqual(await lessonVideo(lesson, asset), {
      status: "failed",
      url: null,
      delivery: null,
    });
    await ok(409, "DELETE", `/api/assets/${asset.id}`);
    await ok(200, "PATCH", `/api/activities/${lesson}`, { assetIds: [] });
  });

  await step("deleting the failed asset deletes it at the provider", () => deleteAsset(asset));
}

async function main() {
  const { ticket, asset } = await step("a course video gets this host's ticket", async () => {
    const ticket = await newVideo();
    checkTicket(ticket);
    return { ticket, asset: ticket.asset };
  });
  const read = () => ok(200, "GET", `/api/assets/${asset.id}`);
  const confirm = () => ok(200, "POST", `/api/assets/${asset.id}/confirm`);
  if (HOST === "mux") {
    await fake("hold", { provider: HOST, key: await uploadKey(asset) });
  }

  const sha256 = await step("a page on another origin sends the bytes", async () => {
    const query = new URLSearchParams({
      package: HOST,
      size: String(SIZE),
      ticket: JSON.stringify(ticket),
    });
    await browser("open", `${HARNESS}/_harness/?${query}`);
    await browser("wait", "--fn", "document.body.dataset.result !== undefined");
    const page = JSON.parse(await browser("eval", "({ ...document.body.dataset })"));
    assert.equal(page.result, "done");
    const stored = await fake(`uploads/${HOST}/${encodeURIComponent(await uploadKey(asset))}`);
    assert.deepEqual(stored, { bytes: SIZE, size: SIZE, complete: true, sha256: page.sha256 });
    return page.sha256;
  });

  if (HOST === "mux") {
    await step("a confirm before Mux has made the asset leaves it pending", async () => {
      assert.equal((await confirm()).status, "pending");
      await fake("release", { provider: HOST, key: await uploadKey(asset) });
    });
  }

  const key = await step("confirm answers processing", async () => {
    const confirmed = await confirm();
    assert.equal(confirmed.status, "processing");
    assert.equal(confirmed.url, null);
    return providerKey(asset);
  });

  const run = Date.now().toString(36);
  const moduleTitle = `Video hosting ${HOST} ${run}`;
  const modules = await ok(200, "POST", `/api/courses/${course.id}/modules`, {
    title: moduleTitle,
  });
  const module = modules.find(({ title }) => title === moduleTitle);
  leftovers.push(`/api/modules/${module.id}`);
  const lesson = await step("a lesson takes the video while it is processing", async () => {
    const id = await lessonWith(module, asset, `Pronunciation on ${HOST}`);
    assert.deepEqual(await lessonVideo(id, asset), {
      status: "processing",
      url: null,
      delivery: null,
    });
    return id;
  });

  if (FINISH_VIA === "notify") {
    await step("the provider's notification makes it ready", async () => {
      await fake("finish", { provider: HOST, key, durationSeconds: DURATION });
      await notify(key);
      assert.equal((await read()).status, "ready");
    });
  } else {
    await step("the refresh job makes it ready with no notification", async () => {
      await fake("finish", { provider: HOST, key, durationSeconds: DURATION });
      await until("the refresh job", REFRESH_WAIT_MS, async () => {
        const { status, failureReason } = await read();
        assert.notEqual(status, "failed", `the video failed: ${failureReason}`);
        return status === "ready";
      });
    });
  }

  await step("the ready video has its duration and this host's link", async () => {
    const ready = await read();
    const { status, host, delivery, durationSeconds, processingPercent, failureReason } = ready;
    assert.deepEqual(
      { status, host, delivery, durationSeconds, processingPercent, failureReason },
      {
        status: "ready",
        host: HOST,
        delivery: "hls",
        durationSeconds: DURATION,
        processingPercent: null,
        failureReason: null,
      },
    );
    await checkLink(ready.url, asset);
    if (!keepsAFile) {
      assert.equal(ready.downloadUrl, null);
      return;
    }
    const file = await fetch(ready.downloadUrl);
    assert.equal(file.status, 200);
    const bytes = Buffer.from(await file.arrayBuffer());
    assert.equal(createHash("sha256").update(bytes).digest("hex"), sha256, "the download differs");
  });

  await step("the lesson saved before that hands out the stream, with no second save", async () => {
    const { status, url, delivery } = await lessonVideo(lesson, asset);
    assert.deepEqual({ status, delivery }, { status: "ready", delivery: "hls" });
    await checkLink(url, asset);
  });

  const download = await ok(201, "POST", "/api/downloads", {
    title: `Video hosting ${HOST} ${run}`,
  });
  leftovers.push(`/api/downloads/${download.id}`);
  await step(
    keepsAFile ? "a download takes the video" : "a download refuses the video with 409",
    async () => {
      const added = await call("POST", `/api/downloads/${download.id}/assets`, {
        assetId: asset.id,
      });
      assert.equal(added.status, keepsAFile ? 200 : 409, added.text);
      if (!keepsAFile) {
        assert.match(added.text, /no file to save/);
      }
    },
  );

  await step("deleting the asset deletes the video at the provider", async () => {
    await ok(204, "DELETE", `/api/downloads/${download.id}`);
    await ok(200, "PATCH", `/api/activities/${lesson}`, { assetIds: [] });
    if (keepsAFile) {
      await checkFolder(FAKE, { orgId: asset.orgId, assetId: asset.id });
    }
    await deleteAsset(asset);
  });

  await failedVideo(module);
  await ok(200, "DELETE", `/api/modules/${module.id}`);
}

try {
  await main();
  console.log(`ok ${HOST}`);
  await closeBrowser();
} catch (error) {
  console.log(
    interrupted.signal.aborted ? `interrupted ${HOST}` : `FAIL ${HOST}: ${error.message}`,
  );
  process.exitCode ||= 1;
  await closeBrowser();
  for (const path of leftovers.reverse()) {
    await request("DELETE", path).catch(() => undefined);
  }
}
