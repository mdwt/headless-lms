import assert from "node:assert/strict";

const API = process.env.E2E_API_URL ?? "http://localhost:8000";
const ORIGIN = process.env.E2E_ADMIN_ORIGIN ?? "http://localhost:8001";
const BYTES = "an upload to a new project\n";
let cookie = "";

async function post(path, body) {
  const res = await fetch(`${API}${path}`, {
    method: "POST",
    headers: { origin: ORIGIN, "content-type": "application/json", ...(cookie && { cookie }) },
    body: JSON.stringify(body ?? {}),
  });
  const text = await res.text();
  assert(res.ok, `POST ${path} answered ${res.status}: ${text}`);
  const session = res.headers.getSetCookie().find((c) => c.includes("session_token="));
  if (session) {
    cookie = session.split(";")[0];
  }
  return JSON.parse(text);
}

await post("/api/auth/sign-up/email", {
  name: "Ada Admin",
  email: `ada.${Date.now()}@example.com`,
  password: "correct-horse-battery",
});
await post("/api/organizations", { name: "Acme Academy" });

const ticket = await post("/api/assets", { filename: "notes.txt", contentType: "text/plain" });
const upload = await fetch(ticket.uploadUrl, {
  method: ticket.method,
  headers: ticket.headers,
  body: BYTES,
});
assert(upload.ok, `storage answered ${upload.status}: ${await upload.text()}`);

const asset = await post(`/api/assets/${ticket.asset.id}/confirm`);
assert.equal(asset.status, "ready");
const download = await fetch(asset.url);
assert.equal(await download.text(), BYTES);
console.log(`Uploaded to ${new URL(ticket.uploadUrl).pathname} and read back`);
