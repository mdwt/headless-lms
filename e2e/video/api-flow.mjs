import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import { FILENAME, MIB, PROVIDERS, fakeOrigin, providerEnv } from "./mint-ticket.mjs";

const HOST = process.env.VIDEO_HOST ?? "";
const API = (process.env.E2E_API_URL ?? "http://localhost:8000").replace(/\/+$/, "");
const SEED_FILE = process.env.E2E_SEED_FILE ?? "e2e/.seed.json";
const SESSION = process.env.E2E_BROWSER_SESSION ?? `video-api-${process.pid}`;
const FINISH_VIA = process.env.E2E_FINISH_VIA ?? "notify";
const SIZE = Number(process.env.E2E_UPLOAD_SIZE ?? 20 * MIB);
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

async function call(method, path, body) {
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

async function ok(status, method, path, body) {
  const answer = await call(method, path, body);
  assert.equal(
    answer.status,
    status,
    `${method} ${path} answered ${answer.status}: ${answer.text}`,
  );
  return answer.json;
}

async function fake(path, body) {
  const response = await fetch(`${FAKE}/_fake/${path}`, {
    ...(body === undefined
      ? {}
      : {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
  });
  const text = await response.text();
  assert.ok(response.ok, `the fake answered ${response.status} to ${path}: ${text}`);
  return JSON.parse(text);
}

async function browser(...args) {
  const { stdout } = await execute("agent-browser", ["--session", SESSION, ...args], {
    env: { AGENT_BROWSER_DEFAULT_TIMEOUT: "60000", ...process.env },
  });
  return stdout;
}

async function until(what, timeoutMs, probe) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const found = await probe();
    if (found) {
      return found;
    }
    assert.ok(Date.now() < deadline, `waited ${timeoutMs / 1000} s for ${what}`);
    await sleep(500);
  }
}

async function step(name, action) {
  try {
    const result = await action();
    console.log(`PASS ${HOST}: ${name}`);
    return result;
  } catch (error) {
    console.log(`FAIL ${HOST}: ${name}\n${error.stack ?? error}`);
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

function claims(token) {
  const [, payload] = token.split(".");
  return JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
}

function linkPattern({ orgId, id }) {
  const token = "[\\w-]+\\.[\\w-]+\\.[\\w-]+";
  const literal = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(
    {
      cloudflare: `^https://customer-${env.CLOUDFLARE_STREAM_CUSTOMER_CODE}\\.cloudflarestream\\.com/(?<token>${token})/manifest/video\\.m3u8$`,
      mux: `^https://stream\\.mux\\.com/(?<video>\\w+)\\.m3u8\\?token=(?<token>${token})$`,
      bunny: `^https://${literal(env.BUNNY_STREAM_CDN_HOSTNAME ?? "")}/bcdn_token=HS256-[\\w-]+&expires=\\d+&token_path=%2F(?<video>[0-9a-f-]{36})%2F/\\k<video>/playlist\\.m3u8$`,
      mediaconvert: `^${literal(FAKE)}/v/(?<token>${token})/org/${orgId}/video/${id}/hls/index\\.m3u8$`,
    }[HOST],
  );
}

function checkLink(url, asset, key) {
  assert.match(url, linkPattern(asset));
  const { token, video } = linkPattern(asset).exec(url).groups;
  if (token) {
    const { exp, sub, aud, p } = claims(token);
    assert.ok(exp > Date.now() / 1000, "the link has expired");
    if (HOST === "cloudflare") {
      assert.equal(sub, key);
    } else if (HOST === "mux") {
      assert.deepEqual({ sub, aud }, { sub: video, aud: "v" });
      assert.equal(video, key.split(":")[2]);
    } else {
      assert.equal(p, `org/${asset.orgId}/video/${asset.id}/hls/`);
    }
  } else {
    assert.equal(video, key);
  }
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

async function main() {
  const { ticket, asset } = await step("a course video gets this host's ticket", async () => {
    const ticket = await ok(201, "POST", "/api/assets", {
      filename: FILENAME,
      contentType: "video/mp4",
      size: SIZE,
      contentId: course.id,
    });
    checkTicket(ticket);
    return { ticket, asset: ticket.asset };
  });
  const read = () => ok(200, "GET", `/api/assets/${asset.id}`);

  await step("a page on another origin sends the bytes", async () => {
    const query = new URLSearchParams({
      package: HOST,
      size: String(SIZE),
      ticket: JSON.stringify(ticket),
    });
    await browser("open", `${HARNESS}/_harness/?${query}`);
    await browser("wait", "--fn", "document.body.dataset.result !== undefined");
    const page = JSON.parse(await browser("eval", "({ ...document.body.dataset })"));
    assert.equal(page.result, "done");
    const key =
      HOST === "mediaconvert"
        ? `org/${asset.orgId}/video/${asset.id}/${FILENAME}`
        : await providerKey(asset);
    const stored = await fake(`uploads/${HOST}/${encodeURIComponent(key)}`);
    assert.deepEqual(stored, { bytes: SIZE, size: SIZE, complete: true, sha256: page.sha256 });
  });

  const key = await step("confirm answers processing", async () => {
    const confirmed = await ok(200, "POST", `/api/assets/${asset.id}/confirm`);
    assert.equal(confirmed.status, "processing");
    assert.equal(confirmed.url, null);
    return providerKey(asset);
  });

  if (FINISH_VIA === "notify") {
    await step("the provider's notification makes it ready", async () => {
      await fake("finish", { provider: HOST, key, durationSeconds: DURATION });
      const to = `${API}/api/video-hosts/${HOST}/notifications`;
      const answer = await fake("notify", { provider: HOST, key, to });
      assert.equal(answer.status, 204, `the API answered ${answer.status}: ${answer.body}`);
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
    checkLink(ready.url, asset, await providerKey(asset));
    if (!keepsAFile) {
      assert.equal(ready.downloadUrl, null);
      return;
    }
    assert.equal((await fetch(ready.url)).status, 200);
    const file = await fetch(ready.downloadUrl);
    assert.equal(file.status, 200);
    assert.equal((await file.arrayBuffer()).byteLength, SIZE);
  });

  const run = Date.now().toString(36);
  const moduleTitle = `Video hosting ${HOST} ${run}`;
  const modules = await ok(200, "POST", `/api/courses/${course.id}/modules`, {
    title: moduleTitle,
  });
  const module = modules.find(({ title }) => title === moduleTitle);
  const lesson = await step("a lesson with the video hands out its stream", async () => {
    const added = await ok(200, "POST", `/api/modules/${module.id}/activities`, {
      settings: { title: `Pronunciation on ${HOST}`, published: true },
      assetIds: [asset.id],
    });
    const [{ id }] = added.find((each) => each.id === module.id).activities;
    const { files } = await ok(200, "GET", `/api/activities/${id}`);
    assert.deepEqual(
      files.map(({ assetId, delivery }) => ({ assetId, delivery })),
      [{ assetId: asset.id, delivery: "hls" }],
    );
    checkLink(files[0].url, asset, await providerKey(asset));
    if (keepsAFile) {
      assert.equal((await fetch(files[0].downloadUrl)).status, 200);
    } else {
      assert.equal(files[0].downloadUrl, null);
    }
    return id;
  });

  const download = await ok(201, "POST", "/api/downloads", {
    title: `Video hosting ${HOST} ${run}`,
  });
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
    const lastKey = await providerKey(asset);
    await ok(204, "DELETE", `/api/downloads/${download.id}`);
    await ok(200, "PATCH", `/api/activities/${lesson}`, { assetIds: [] });
    await ok(204, "DELETE", `/api/assets/${asset.id}`);
    const sent = await until("the provider's delete", 10_000, async () =>
      (await fake(`requests?provider=${HOST}`)).find(deleteOf(lastKey)),
    );
    const expected = { cloudflare: 200, mux: 204, bunny: 200, mediaconvert: 409 }[HOST];
    assert.equal(sent.status, expected);
    if (keepsAFile) {
      const stored = await until("the bucket to be emptied", 10_000, async () => {
        const left = await fake(`uploads/${HOST}/${encodeURIComponent(lastKey)}`);
        return left.complete ? null : left;
      });
      assert.equal(stored.bytes, 0);
    }
    await ok(404, "GET", `/api/assets/${asset.id}`);
  });
  await ok(200, "DELETE", `/api/modules/${module.id}`);
}

try {
  await main();
  console.log(`ok ${HOST}`);
} catch (error) {
  console.log(`FAIL ${HOST}: ${error.message}`);
  process.exitCode = 1;
} finally {
  await browser("close").catch(() => undefined);
}
