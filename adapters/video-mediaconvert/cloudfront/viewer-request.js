import cf from "cloudfront";
import crypto from "crypto";

const kvs = cf.kvs();
const SECRET_KEY = "video-token-secret";
const MOUNT = "/v/";
const TRAVERSAL = ["..", "//", "\\", "%2e", "%2f", "%5c"];
const UNAUTHORIZED = { statusCode: 401, statusDescription: "Unauthorized" };

function sameSignature(actual, expected) {
  if (actual.length !== expected.length) {
    return false;
  }
  let difference = 0;
  for (let i = 0; i < expected.length; i += 1) {
    difference |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return difference === 0;
}

function signedPrefix(token, secret) {
  const parts = token.split(".");
  if (parts.length !== 3) {
    return null;
  }
  const expected = crypto
    .createHmac("sha256", secret)
    .update(parts[0] + "." + parts[1])
    .digest("base64url");
  if (!sameSignature(parts[2], expected)) {
    return null;
  }
  const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  if (!payload || typeof payload.exp !== "number" || payload.exp * 1000 <= Date.now()) {
    return null;
  }
  if (typeof payload.p !== "string" || payload.p.length < 2 || !payload.p.endsWith("/")) {
    return null;
  }
  return payload.p;
}

function climbs(uri) {
  const lower = uri.toLowerCase();
  return TRAVERSAL.some((form) => lower.includes(form));
}

async function handler(event) {
  const request = event.request;
  const uri = request.uri;
  if (!uri.startsWith(MOUNT) || climbs(uri)) {
    return UNAUTHORIZED;
  }
  const end = uri.indexOf("/", MOUNT.length);
  if (end === -1) {
    return UNAUTHORIZED;
  }
  try {
    const secret = await kvs.get(SECRET_KEY);
    if (!secret) {
      return UNAUTHORIZED;
    }
    const prefix = signedPrefix(uri.slice(MOUNT.length, end), secret);
    if (!prefix || !uri.slice(end + 1).startsWith(prefix)) {
      return UNAUTHORIZED;
    }
  } catch (error) {
    return UNAUTHORIZED;
  }
  request.uri = uri.slice(end);
  return request;
}
