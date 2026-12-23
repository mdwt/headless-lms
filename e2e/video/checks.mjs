import assert from "node:assert/strict";

export async function control(origin, path, body) {
  const response = await fetch(`${origin}/_fake/${path}`, {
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

function uris(playlist) {
  return playlist.split(/\r?\n/).filter((line) => line && !line.startsWith("#"));
}

export async function play(url) {
  const manifest = await fetch(url);
  assert.equal(manifest.status, 200, `the manifest answered ${manifest.status}`);
  assert.equal(manifest.headers.get("access-control-allow-origin"), "*");
  const renditions = uris(await manifest.text());
  assert.ok(renditions.length > 0, "the manifest names no rendition");
  for (const rendition of renditions) {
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
}

export async function checkPlayback(origin, { provider, key, url }) {
  if (provider === "mediaconvert") {
    await play(url);
    const [, , token] = new URL(url).pathname.split("/");
    return JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8")).exp;
  }
  return (await control(origin, "playback", { provider, key, url })).expiresAt;
}

export function checkLifetime(provider, expiresAt, expiresInSeconds) {
  const expected = provider === "cloudflare" ? Math.min(expiresInSeconds, 86400) : expiresInSeconds;
  const lifetime = expiresAt - Date.now() / 1000;
  assert.ok(
    Math.abs(lifetime - expected) < 60,
    `the link lasts ${Math.round(lifetime)} s, expected ${expected}`,
  );
}

export async function videoFiles(origin, { orgId, assetId }) {
  const query = new URLSearchParams({ prefix: `org/${orgId}/video/${assetId}/` });
  return control(origin, `objects?${query}`);
}

export async function checkFolder(origin, video) {
  const files = await videoFiles(origin, video);
  for (const kind of [
    /\.mp4$/,
    /\/hls\/index\.m3u8$/,
    /\/hls\/(?!index\.m3u8)[^/]+\.m3u8$/,
    /\.ts$/,
  ]) {
    assert.ok(
      files.some((name) => kind.test(name)),
      `the bucket holds no ${kind} of the video: ${files.join(", ")}`,
    );
  }
}
