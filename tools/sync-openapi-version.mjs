import { readFileSync, writeFileSync } from "node:fs";

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));

const { version } = read("../packages/server/package.json");
const spec = read("../packages/sdk/openapi.json");
spec.info.version = version;

for (const path of ["../packages/sdk/openapi.json", "../apps/website/public/openapi.json"]) {
  writeFileSync(new URL(path, import.meta.url), `${JSON.stringify(spec, null, 2)}\n`);
}
