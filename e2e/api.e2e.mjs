import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

const API = (process.env.E2E_API_URL ?? "http://localhost:8000").replace(/\/+$/, "");
const ADMIN_ORIGIN = process.env.E2E_ADMIN_ORIGIN ?? "http://localhost:8001";
const STUDENT_ORIGIN = process.env.E2E_STUDENT_ORIGIN ?? "http://localhost:8002";
const EMAIL_DIR = process.env.EMAIL_SINK_DIR;
const RESULTS_DIR = resolve(process.env.E2E_RESULTS_DIR ?? "e2e/results");
const SEED_FILE = resolve(process.env.E2E_SEED_FILE ?? "e2e/.seed.json");
const RUN_TIMEOUT_MS = Number(process.env.E2E_RUN_TIMEOUT_MS ?? 120_000);
const CHECK_STORAGE = process.env.E2E_CHECK_STORAGE === "1";
const UNTRUSTED_ORIGIN = "http://untrusted.example.com";

const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const password = `E2e-${suffix}-Passw0rd!`;
const owner = {
  name: "Avery Example",
  firstName: "Avery",
  email: `owner.${suffix}@example.com`,
  password,
  cookie: null,
};
const learner = {
  name: "Robin Sample",
  firstName: "Robin",
  email: `learner.${suffix}@example.com`,
  password,
  cookie: null,
};
const ctx = {};
const results = [];

class Skip extends Error {}

function need(...keys) {
  const missing = keys.filter((key) => ctx[key] === undefined || ctx[key] === null);
  if (missing.length > 0) {
    throw new Skip(`needs ${missing.join(", ")} from an earlier step`);
  }
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function expectStatus(res, ...statuses) {
  assert(
    statuses.includes(res.status),
    `expected HTTP ${statuses.join(" or ")}, got ${res.status}: ${res.text.slice(0, 500)}`,
  );
  return res;
}

async function step(name, fn) {
  const started = Date.now();
  try {
    const detail = await fn();
    results.push({ name, status: "pass", ms: Date.now() - started, ...(detail && { detail }) });
    console.log(`PASS ${name}${detail ? ` (${detail})` : ""}`);
  } catch (err) {
    const status = err instanceof Skip ? "skip" : "fail";
    results.push({ name, status, ms: Date.now() - started, error: err.message });
    console.log(`${status.toUpperCase()} ${name}: ${err.message}`);
  }
}

function sessionCookie(response) {
  for (const header of response.headers.getSetCookie()) {
    const [pair] = header.split(";");
    if (/^(__Secure-)?better-auth\.session_token=/.test(pair) && !/=$/.test(pair)) {
      return pair;
    }
  }
  return null;
}

async function call(method, path, options = {}) {
  const { as, origin, body, headers = {}, query } = options;
  const url = new URL(`${API}${path}`);
  for (const [key, value] of Object.entries(query ?? {})) {
    url.searchParams.append(key, String(value));
  }
  const sent = { ...headers };
  if (origin !== undefined) {
    sent.origin = origin;
  }
  if (as?.cookie) {
    sent.cookie = as.cookie;
  }
  if (body !== undefined) {
    sent["content-type"] = "application/json";
  }
  const response = await fetch(url, {
    method,
    headers: sent,
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "manual",
  });
  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: response.status, json, text, response };
}

async function signUp(user, origin) {
  const res = expectStatus(
    await call("POST", "/api/auth/sign-up/email", {
      origin,
      body: { email: user.email, password: user.password, name: user.name },
    }),
    200,
  );
  const cookie = sessionCookie(res.response);
  assert(cookie, "sign-up set no session cookie");
  user.cookie = cookie;
  return res.json;
}

async function signIn(user, origin) {
  const res = expectStatus(
    await call("POST", "/api/auth/sign-in/email", {
      origin,
      body: { email: user.email, password: user.password },
    }),
    200,
  );
  const cookie = sessionCookie(res.response);
  assert(cookie, "sign-in set no session cookie");
  user.cookie = cookie;
  return res.json;
}

const asOwner = (method, path, options = {}) =>
  call(method, path, { as: owner, origin: ADMIN_ORIGIN, ...options });
const asLearner = (method, path, options = {}) =>
  call(method, path, { as: learner, origin: STUDENT_ORIGIN, ...options });

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

async function poll(what, timeoutMs, probe) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    last = await probe();
    if (last.done) {
      return last.value;
    }
    await sleep(1000);
  }
  throw new Error(
    `timed out after ${timeoutMs} ms waiting for ${what}${last?.why ? `: ${last.why}` : ""}`,
  );
}

async function emailsTo(address) {
  if (!EMAIL_DIR) {
    throw new Error("EMAIL_SINK_DIR is not set, so sent emails cannot be read");
  }
  let names = [];
  try {
    names = await readdir(EMAIL_DIR);
  } catch {
    return [];
  }
  const found = [];
  for (const name of names.filter((file) => file.endsWith(".json")).sort()) {
    const message = JSON.parse(await readFile(join(EMAIL_DIR, name), "utf8"));
    if (String(message.to).toLowerCase() === address.toLowerCase()) {
      found.push({ file: name, ...message });
    }
  }
  return found;
}

function inviteToken(message) {
  const match = `${message.text ?? ""}\n${message.html ?? ""}`.match(/[?&]token=([^&"'\s<>]+)/);
  return match ? decodeURIComponent(match[1].replace(/&amp;$/, "")) : null;
}

async function run() {
  await step("API answers /health", async () => {
    const res = expectStatus(await call("GET", "/health"), 200);
    assert(res.json?.status === "ok", `unexpected body ${res.text}`);
  });

  await step("owner signs up with email and password", async () => {
    const body = await signUp(owner, ADMIN_ORIGIN);
    assert(body.user?.email === owner.email, "sign-up returned another user");
  });

  await step("learner signs up with email and password", async () => {
    const body = await signUp(learner, ADMIN_ORIGIN);
    assert(body.user?.email === learner.email, "sign-up returned another user");
  });

  await step("sign-in with a wrong password is refused", async () => {
    const res = await call("POST", "/api/auth/sign-in/email", {
      origin: ADMIN_ORIGIN,
      body: { email: owner.email, password: `${owner.password}x` },
    });
    expectStatus(res, 401);
    assert(!sessionCookie(res.response), "a refused sign-in set a session cookie");
  });

  await step("owner signs in and the session reads back", async () => {
    await signIn(owner, ADMIN_ORIGIN);
    const res = expectStatus(await asOwner("GET", "/api/auth/get-session"), 200);
    assert(res.json?.user?.email === owner.email, `session is for ${res.json?.user?.email}`);
  });

  await step("owner creates an organization", async () => {
    const res = expectStatus(
      await asOwner("POST", "/api/organizations", {
        body: { name: `E2E Academy ${suffix}`, slug: `e2e-${suffix}` },
      }),
      201,
    );
    ctx.org = res.json;
    const current = expectStatus(await asOwner("GET", "/api/organizations/current"), 200);
    assert(current.json.id === ctx.org.id, "the new organization is not the active one");
    return ctx.org.id;
  });

  await step("cookie write without Origin is refused with 403", async () => {
    need("org");
    const res = await call("POST", "/api/courses", {
      as: owner,
      body: { title: `Refused without origin ${suffix}` },
    });
    expectStatus(res, 403);
  });

  await step(
    "cookie write with Origin: null is refused with 403, even with a trusted Referer",
    async () => {
      need("org");
      const res = await call("POST", "/api/courses", {
        as: owner,
        origin: "null",
        headers: { referer: `${ADMIN_ORIGIN}/courses` },
        body: { title: `Refused null origin ${suffix}` },
      });
      expectStatus(res, 403);
    },
  );

  await step("cookie write from an untrusted Origin is refused with 403", async () => {
    need("org");
    const res = await call("POST", "/api/courses", {
      as: owner,
      origin: UNTRUSTED_ORIGIN,
      body: { title: `Refused untrusted origin ${suffix}` },
    });
    expectStatus(res, 403);
  });

  await step("cookie write from the admin Origin creates a course with no category", async () => {
    need("org");
    const res = expectStatus(
      await asOwner("POST", "/api/courses", { body: { title: `E2E Draft Course ${suffix}` } }),
      201,
    );
    assert(res.json.category === "", `category is ${JSON.stringify(res.json.category)}`);
    ctx.draftCourse = res.json;
  });

  await step("refused writes left no course behind", async () => {
    need("draftCourse");
    const res = expectStatus(
      await asOwner("GET", "/api/courses", { query: { pageSize: 100 } }),
      200,
    );
    const titles = res.json.rows.map((row) => row.title);
    assert(
      titles.every((title) => !title.startsWith("Refused")),
      `found ${titles.filter((title) => title.startsWith("Refused")).join(", ")}`,
    );
    assert(res.json.total === 1, `expected 1 course, found ${res.json.total}`);
  });

  await step("list endpoint refuses an undeclared query parameter with 400", async () => {
    need("org");
    expectStatus(await asOwner("GET", "/api/automations", { query: { undeclared: "1" } }), 400);
  });

  await step("list endpoint accepts a declared query parameter", async () => {
    need("org");
    const res = expectStatus(
      await asOwner("GET", "/api/automations", { query: { enabled: "true", pageSize: 5 } }),
      200,
    );
    assert(Array.isArray(res.json.rows), "no rows in the page");
  });

  await step("organization name over 100 characters is refused with 400", async () => {
    need("org");
    expectStatus(
      await asOwner("PATCH", "/api/organizations", { body: { name: "o".repeat(101) } }),
      400,
    );
  });

  await step("module title of 201 characters is refused with 400", async () => {
    need("draftCourse");
    expectStatus(
      await asOwner("POST", `/api/courses/${ctx.draftCourse.id}/modules`, {
        body: { title: "m".repeat(201) },
      }),
      400,
    );
  });

  await step("module title of 200 characters is accepted", async () => {
    need("draftCourse");
    const title = "m".repeat(200);
    const res = expectStatus(
      await asOwner("POST", `/api/courses/${ctx.draftCourse.id}/modules`, { body: { title } }),
      200,
    );
    assert(res.json.length === 1 && res.json[0].title === title, "the module did not come back");
  });

  await step("owner creates the course app on the student domain", async () => {
    need("org");
    const res = expectStatus(
      await asOwner("POST", "/api/apps", {
        body: {
          name: "E2E Learning",
          slug: "learn",
          domain: STUDENT_ORIGIN,
          courses: true,
          community: true,
        },
      }),
      201,
    );
    ctx.app = res.json;
    const at = expectStatus(await call("GET", "/api/app", { origin: STUDENT_ORIGIN }), 200);
    assert(at.json.organization.name === ctx.org.name, "the app answers for another organization");
    assert(at.json.app.courses === true, "the app does not serve courses");
  });

  await step("owner builds and publishes a course with a reviewed discussion", async () => {
    need("org");
    const title = `E2E Published Course ${suffix}`;
    const course = expectStatus(
      await asOwner("POST", "/api/courses", {
        body: { title, description: "A synthetic course for the end-to-end run." },
      }),
      201,
    ).json;
    const moduleTitle = "Getting started";
    const modules = expectStatus(
      await asOwner("POST", `/api/courses/${course.id}/modules`, { body: { title: moduleTitle } }),
      200,
    ).json;
    const lessonTitle = "Welcome lesson";
    const withActivity = expectStatus(
      await asOwner("POST", `/api/modules/${modules[0].id}/activities`, {
        body: { settings: { title: lessonTitle, published: true } },
      }),
      200,
    ).json;
    const activity = withActivity[0].activities[0];
    assert(activity?.title === lessonTitle, "the activity did not come back");
    const published = expectStatus(
      await asOwner("PATCH", `/api/courses/${course.id}`, {
        body: {
          status: "published",
          settings: {
            comments: { enabled: true, threaded: true, requireReview: true, reactions: true },
          },
        },
      }),
      200,
    ).json;
    assert(published.status === "published", `status is ${published.status}`);
    assert(published.settings.comments?.requireReview === true, "review is not required");
    ctx.course = { id: course.id, title, moduleTitle, lessonTitle };
    ctx.activityId = activity.id;
  });

  await step("automation triggers list entitlement.created with accessGranted", async () => {
    need("org");
    const res = expectStatus(await asOwner("GET", "/api/automations/triggers"), 200);
    const trigger = res.json.triggers.find((item) => item.type === "entitlement.created");
    assert(trigger, "entitlement.created is not a trigger");
    assert(trigger.emailTemplates.includes("accessGranted"), "accessGranted is not sendable");
  });

  await step("owner creates a workflow that emails on entitlement.created", async () => {
    need("org");
    const res = expectStatus(
      await asOwner("POST", "/api/automations", {
        body: {
          name: `E2E access email ${suffix}`,
          triggers: ["entitlement.created"],
          actions: [{ type: "sendEmail", input: { template: "accessGranted" } }],
        },
      }),
      201,
    );
    assert(res.json.enabled === true, "the workflow is not enabled");
    ctx.automationId = res.json.id;
  });

  await step("owner invites the learner to the student app", async () => {
    need("app");
    const res = expectStatus(
      await asOwner("POST", "/api/organizations/invites", {
        body: {
          email: learner.email,
          firstName: "Robin",
          lastName: "Sample",
          domain: STUDENT_ORIGIN,
          sendEmail: true,
        },
      }),
      201,
    );
    assert(res.json.status === "invited", `status is ${res.json.status}`);
    ctx.learnerOrgUserId = res.json.id;
  });

  await step("invite email reaches the email sink with a token", async () => {
    need("learnerOrgUserId");
    ctx.inviteToken = await poll("the invite email", 30_000, async () => {
      const token = (await emailsTo(learner.email)).map(inviteToken).find(Boolean);
      return token ? { done: true, value: token } : { done: false, why: "no invite email yet" };
    });
  });

  await step("learner accepts the invite on the student domain", async () => {
    need("inviteToken");
    await signIn(learner, STUDENT_ORIGIN);
    expectStatus(
      await asLearner("POST", "/api/organizations/invites/accept", {
        body: { token: ctx.inviteToken },
      }),
      200,
    );
    const current = expectStatus(await asLearner("GET", "/api/organizations/current"), 200);
    assert(current.json.id === ctx.org.id, "the learner is in another organization");
    ctx.learnerJoined = true;
  });

  await step("learner signs in on the student domain into the organization", async () => {
    need("learnerJoined");
    await signIn(learner, STUDENT_ORIGIN);
    const res = expectStatus(await asLearner("GET", "/api/auth/get-session"), 200);
    assert(res.json?.session?.activeOrganizationId, "the session has no active organization");
  });

  await step("owner grants the learner the published course", async () => {
    need("course", "learnerOrgUserId");
    const res = expectStatus(
      await asOwner("POST", "/api/entitlements", {
        body: { orgUserId: ctx.learnerOrgUserId, contentId: ctx.course.id, expiresAt: null },
      }),
      201,
    );
    assert(res.json.status === "active", `grant status is ${res.json.status}`);
    ctx.granted = true;
  });

  await step("the workflow run reaches a final status", async () => {
    need("automationId", "granted");
    const run = await poll("a finished workflow run", RUN_TIMEOUT_MS, async () => {
      const res = await asOwner("GET", `/api/automations/${ctx.automationId}/runs`);
      if (res.status !== 200) {
        return { done: false, why: `runs answered ${res.status}` };
      }
      const row = res.json.rows[0];
      if (!row) {
        return { done: false, why: "no run yet" };
      }
      return row.status === "running"
        ? { done: false, why: "the run is still running" }
        : { done: true, value: row };
    });
    ctx.runId = run.id;
    assert(
      run.status === "completed",
      `run ${run.id} ended ${run.status}: ${JSON.stringify(run.actionResults)}`,
    );
    assert(run.trigger === "entitlement.created", `run trigger is ${run.trigger}`);
    return `${run.id} ${run.status}`;
  });

  await step("the workflow's email reached the learner", async () => {
    need("runId", "course");
    const mails = await emailsTo(learner.email);
    const access = mails.find((mail) => `${mail.subject}\n${mail.text}`.includes(ctx.course.title));
    assert(access, `none of the learner's ${mails.length} emails names the granted course`);
    return access.subject;
  });

  await step("a run reads back by id", async () => {
    need("runId");
    const res = expectStatus(await asOwner("GET", `/api/automations/runs/${ctx.runId}`), 200);
    assert(res.json.automationId === ctx.automationId, "the run names another workflow");
  });

  await step("deleting the workflow keeps its runs listed", async () => {
    need("automationId", "runId");
    expectStatus(await asOwner("DELETE", `/api/automations/${ctx.automationId}`), 204);
    expectStatus(await asOwner("GET", `/api/automations/${ctx.automationId}`), 404);
    const res = expectStatus(
      await asOwner("GET", `/api/automations/${ctx.automationId}/runs`),
      200,
    );
    assert(
      res.json.rows.some((row) => row.id === ctx.runId),
      "the deleted workflow's run is not listed",
    );
  });

  await step("runs of an unknown workflow answer 404", async () => {
    need("org");
    expectStatus(await asOwner("GET", `/api/automations/aut_unknown${suffix}/runs`), 404);
  });

  await step("learner sees the granted course", async () => {
    need("granted", "learnerJoined");
    const res = expectStatus(
      await asLearner("GET", "/api/courses", { query: { granted: "true" } }),
      200,
    );
    assert(
      res.json.rows.some((row) => row.id === ctx.course.id),
      "the granted course is not listed for the learner",
    );
  });

  await step("learner's comment waits for review", async () => {
    need("activityId", "granted", "learnerJoined");
    const res = expectStatus(
      await asLearner("POST", `/api/activities/${ctx.activityId}/comments`, {
        body: { body: "A question about the welcome lesson." },
      }),
      201,
    );
    assert(res.json.status === "pending", `comment status is ${res.json.status}`);
    ctx.pendingCommentId = res.json.id;
  });

  await step("owner finds the pending comment in moderation", async () => {
    need("pendingCommentId");
    const res = expectStatus(
      await asOwner("GET", "/api/comments", {
        query: { status: "pending", courseId: ctx.course.id },
      }),
      200,
    );
    assert(
      res.json.rows.some((row) => row.id === ctx.pendingCommentId),
      "the pending comment is not in moderation",
    );
  });

  await step("owner approves the pending comment", async () => {
    need("pendingCommentId");
    const res = expectStatus(
      await asOwner("POST", `/api/comments/${ctx.pendingCommentId}/approve`),
      200,
    );
    assert(res.json.status === "published", `comment status is ${res.json.status}`);
  });

  await step("approving a comment that is not pending answers 409", async () => {
    need("pendingCommentId");
    expectStatus(await asOwner("POST", `/api/comments/${ctx.pendingCommentId}/approve`), 409);
  });

  await step("a moderator's own comment is published and approving it answers 409", async () => {
    need("activityId");
    const res = expectStatus(
      await asOwner("POST", `/api/activities/${ctx.activityId}/comments`, {
        body: { body: "Welcome, everyone." },
      }),
      201,
    );
    assert(res.json.status === "published", `comment status is ${res.json.status}`);
    expectStatus(await asOwner("POST", `/api/comments/${res.json.id}/approve`), 409);
  });

  await step("owner sets up a community space with a post", async () => {
    need("org");
    const community = expectStatus(
      await asOwner("POST", "/api/communities", { body: { title: `E2E Community ${suffix}` } }),
      201,
    ).json;
    const space = expectStatus(
      await asOwner("POST", `/api/communities/${community.id}/spaces`, {
        body: { name: "General" },
      }),
      201,
    ).json;
    const post = expectStatus(
      await asOwner("POST", `/api/communities/${community.id}/posts`, {
        body: {
          spaceId: space.id,
          title: "Hello from the run",
          body: "First post.",
          mode: "submit",
        },
      }),
      201,
    ).json;
    assert(post.status === "published", `post status is ${post.status}`);
    ctx.spaceId = space.id;
    ctx.postId = post.id;
  });

  await step("post follow, mute and clear round trip", async () => {
    need("postId");
    for (const state of ["following", "muted", "none"]) {
      expectStatus(
        await asOwner("PUT", `/api/posts/${ctx.postId}/subscription`, { body: { state } }),
        204,
      );
      const post = expectStatus(await asOwner("GET", `/api/posts/${ctx.postId}`), 200).json;
      const now = post.subscription?.state ?? "none";
      assert(now === state, `after ${state} the post reads ${now}`);
    }
  });

  await step("space mute and clear round trip", async () => {
    need("spaceId");
    for (const state of ["muted", "none"]) {
      expectStatus(
        await asOwner("PUT", `/api/spaces/${ctx.spaceId}/subscription`, { body: { state } }),
        204,
      );
      const space = expectStatus(await asOwner("GET", `/api/spaces/${ctx.spaceId}`), 200).json;
      const now = space.subscription?.state ?? "none";
      assert(now === state, `after ${state} the space reads ${now}`);
    }
  });

  await step("owner creates an API key", async () => {
    need("org");
    const res = expectStatus(
      await asOwner("POST", "/api/access/api-keys", {
        body: { name: `e2e ${suffix}`, role: "admin", expiresInDays: 1 },
      }),
      201,
    );
    assert(typeof res.json.key === "string" && res.json.key.length > 0, "no key returned");
    ctx.apiKey = res.json.key;
  });

  await step("API key reads and writes without a browser Origin", async () => {
    need("apiKey");
    const headers = { "x-api-key": ctx.apiKey };
    const list = expectStatus(await call("GET", "/api/courses", { headers }), 200);
    assert(list.json.total >= 2, `the key sees ${list.json.total} courses`);
    const created = expectStatus(
      await call("POST", "/api/courses", { headers, body: { title: `E2E Key Course ${suffix}` } }),
      201,
    );
    assert(created.json.orgId === ctx.org.id, "the key wrote into another organization");
  });

  await step("an API key cannot create another API key", async () => {
    need("apiKey");
    expectStatus(
      await call("POST", "/api/access/api-keys", {
        headers: { authorization: `Bearer ${ctx.apiKey}` },
        body: { name: "nested", role: "admin" },
      }),
      403,
    );
  });

  await step("a revoked session is refused", async () => {
    const throwaway = { ...owner, cookie: null };
    await signIn(throwaway, ADMIN_ORIGIN);
    expectStatus(
      await call("POST", "/api/auth/sign-out", { as: throwaway, origin: ADMIN_ORIGIN }),
      200,
    );
    expectStatus(await call("GET", "/api/organizations/current", { as: throwaway }), 401);
  });

  if (CHECK_STORAGE) {
    await step("library upload goes to object storage and confirms", async () => {
      need("org");
      const bytes = `end-to-end upload ${suffix}\n`;
      const requested = expectStatus(
        await asOwner("POST", "/api/assets", {
          body: { filename: "e2e-notes.txt", contentType: "text/plain" },
        }),
        201,
      ).json;
      const upload = await fetch(requested.uploadUrl, {
        method: requested.method,
        headers: requested.headers,
        body: bytes,
      });
      assert(
        upload.ok,
        `storage answered ${upload.status}: ${(await upload.text()).slice(0, 300)}`,
      );
      const confirmed = expectStatus(
        await asOwner("POST", `/api/assets/${requested.asset.id}/confirm`),
        200,
      ).json;
      assert(confirmed.status === "ready", `asset status is ${confirmed.status}`);
      assert(confirmed.size === Buffer.byteLength(bytes), `stored size is ${confirmed.size}`);
      const download = await fetch(confirmed.url);
      assert(download.ok, `the signed link answered ${download.status}`);
      assert((await download.text()) === bytes, "the stored bytes differ");
    });
  }
}

await mkdir(RESULTS_DIR, { recursive: true });
try {
  await run();
} catch (err) {
  results.push({ name: "runner", status: "fail", error: err.stack ?? String(err) });
  console.log(`FAIL runner: ${err.message}`);
}

const failed = results.filter((item) => item.status !== "pass");
const summary = {
  api: API,
  adminOrigin: ADMIN_ORIGIN,
  studentOrigin: STUDENT_ORIGIN,
  finishedAt: new Date().toISOString(),
  passed: results.length - failed.length,
  failed: failed.length,
  results,
};
await writeFile(join(RESULTS_DIR, "api.json"), `${JSON.stringify(summary, null, 2)}\n`);
await mkdir(dirname(SEED_FILE), { recursive: true });
await writeFile(
  SEED_FILE,
  `${JSON.stringify(
    {
      organization: ctx.org?.name ?? null,
      owner: { email: owner.email, password: owner.password, firstName: owner.firstName },
      learner: { email: learner.email, password: learner.password, firstName: learner.firstName },
      course: ctx.course ?? null,
      apiKey: ctx.apiKey ?? null,
      suffix,
    },
    null,
    2,
  )}\n`,
);
console.log(`\n${summary.passed} passed, ${summary.failed} failed or skipped`);
process.exit(failed.length === 0 ? 0 : 1);
