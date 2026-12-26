// Regenerates content/docs/api from packages/sdk/openapi.json.
// Run after `pnpm gen:sdk`: pnpm --filter website gen:api-docs
import { copyFile, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { generateFiles } from "fumadocs-openapi";
import { createOpenAPI } from "fumadocs-openapi/server";

const openapi = createOpenAPI({
  input: ["../../packages/sdk/openapi.json"],
});

// Every file under content/docs/api is generated. Clear the folder first so the page
// of an operation that left the spec does not stay behind.
await rm("./content/docs/api", { recursive: true, force: true });

await generateFiles({
  input: openapi,
  output: "./content/docs/api",
  per: "operation",
  groupBy: "tag",
  includeDescription: true,
  meta: true,
  index: {
    url: { baseUrl: "/docs/api", contentDir: "." },
    // one landing page per tag folder, with a card per endpoint
    items: (ctx) =>
      Object.values(ctx.generatedEntries).flatMap((entries) =>
        entries
          .filter((entry) => entry.type === "group")
          .map((group) => ({
            path: `${group.path}/index.mdx`,
            title: group.info.title,
            description: group.info.description,
            only: group.entries.map((child) => child.path),
          })),
      ),
  },
});

// The generator rewrites meta.json; re-mark the folder as a root folder so it
// renders as its own sidebar tree, and build the landing page off the tag metas.
const out = "./content/docs/api";
const metaPath = path.join(out, "meta.json");
const generated = JSON.parse(await readFile(metaPath, "utf8"));
const groupOrder = [
  "content",
  "entitlements",
  "people",
  "roles",
  "access",
  "organizations",
  "apps",
  "progress",
  "communities",
  "posts",
  "discussion",
  "events",
  "chats",
  "notifications",
  "assets",
  "automations",
  "integrations",
  "profile",
  "reporting",
  "platform",
  "installation",
];
const meta = {
  ...generated,
  pages: [
    ...groupOrder.filter((dir) => generated.pages.includes(dir)),
    ...generated.pages.filter((dir) => !groupOrder.includes(dir)),
  ],
};
await writeFile(
  metaPath,
  JSON.stringify({ title: "API reference", root: true, pages: ["index", ...meta.pages] }, null, 2),
);

for (const dir of meta.pages) {
  const tag = JSON.parse(await readFile(path.join(out, dir, "meta.json"), "utf8")).title;
  const files = (await readdir(path.join(out, dir))).filter(
    (name) => name.endsWith(".mdx") && name !== "index.mdx",
  );

  for (const name of files) {
    const file = path.join(out, dir, name);
    const raw = await readFile(file, "utf8");
    if (/^metaDescription:/m.test(raw)) {
      continue;
    }

    // `title` may be a folded YAML scalar spanning several indented lines.
    const title = raw
      .match(/^title:[ \t]*([\s\S]*?)\n(?=\S)/m)?.[1]
      .split("\n")
      .map((line) => line.trim())
      .join(" ")
      .replace(/^['"]|['"]$/g, "");
    const operation = JSON.parse(raw.match(/operations=\{(\[[\s\S]*?])\}/)?.[1] ?? "[]")[0];
    if (!title || !operation) {
      continue;
    }

    const endpoint = `${operation.method.toUpperCase()} ${operation.path}`;
    const summary = title
      .replace(/\s*—\s*(.)/g, (_, letter) => `. ${letter.toUpperCase()}`)
      .replace(/\.$/, "");
    const description = `${endpoint}. ${summary}. Headless LMS ${tag} API reference.`;
    await writeFile(
      file,
      raw.replace("---\n", `---\nmetaDescription: ${JSON.stringify(description)}\n`),
    );
  }
}

const intros = JSON.parse(await readFile("./scripts/api-intros.json", "utf8"));
const operationLabels = {};
for (const dir of meta.pages) {
  for (const name of await readdir(path.join(out, dir))) {
    if (!name.endsWith(".mdx") || name === "index.mdx") {
      continue;
    }
    const raw = await readFile(path.join(out, dir, name), "utf8");
    const operation = JSON.parse(raw.match(/operations=\{(\[[\s\S]*?])\}/)?.[1] ?? "[]")[0];
    if (operation) {
      operationLabels[`/docs/api/${dir}/${name.slice(0, -4)}`] =
        `${operation.method.toUpperCase()} ${operation.path}`;
    }
  }

  const { description, intro } = intros[dir] ?? {};
  if (!intro) {
    throw new Error(`scripts/api-intros.json has no introduction for ${dir}`);
  }
  const file = path.join(out, dir, "index.mdx");
  const raw = await readFile(file, "utf8");
  await writeFile(
    file,
    raw
      .replace(/^description:[\s\S]*?\n(?=\S)/m, `description: ${JSON.stringify(description)}\n`)
      .replace("\n<Cards>", () => `\n${intro}\n\n## Endpoints\n\n<Cards>`)
      .replace(
        /<Card href="([^"]*)" (title=(?:"[^"]*"|\{"[^"]*"\}))[\s\S]*?\/>(?=\n(?:<Card |<\/Cards>))/g,
        (_, href, title) =>
          `<Card href="${href}" ${title} description="${operationLabels[href]}" />`,
      ),
  );
}

const cards = await Promise.all(
  meta.pages.map(async (dir) => {
    const m = JSON.parse(await readFile(path.join(out, dir, "meta.json"), "utf8"));
    const description = JSON.stringify(intros[dir].description);
    return `  <Card href="/docs/api/${dir}" title=${JSON.stringify(m.title)} description=${description} />`;
  }),
);
await writeFile(
  path.join(out, "index.mdx"),
  `---
title: API reference
navTitle: Overview
metaTitle: Headless LMS REST API reference, endpoint by endpoint
description: ${JSON.stringify(intros.index.description)}
---

{/* This file was generated by scripts/generate-api-docs.mjs. Do not edit directly. */}

${intros.index.intro}

## Resources

<Cards>
${cards.join("\n")}
</Cards>
`,
);

// Fumadocs still emits the v10 `APIPage` name beside `OpenAPIPage`. This site
// only provides `OpenAPIPage`.
const compat = `  const { APIPage, OpenAPIPage } = props.components ?? {};
  // "APIPage" is the old name from v10, this allows both for backward compatibility
  const Comp = OpenAPIPage ?? APIPage;
`;
for (const dir of meta.pages) {
  const files = (await readdir(path.join(out, dir))).filter((name) => name.endsWith(".mdx"));
  for (const name of files) {
    const file = path.join(out, dir, name);
    const raw = await readFile(file, "utf8");
    if (!raw.includes(compat)) continue;
    await writeFile(
      file,
      raw
        .replace(compat, "  const { OpenAPIPage } = props.components ?? {};\n")
        .replaceAll("<Comp ", "<OpenAPIPage "),
    );
  }
}

// Serve the spec itself so agents and codegen tools can fetch it from the site.
await copyFile("../../packages/sdk/openapi.json", "./public/openapi.json");
