import { readFileSync } from "node:fs";
import path from "node:path";
import { type OpenApiDocument, operationMarkdown } from "@/lib/docs-markdown/src/operation";
import { absoluteLinks, widgetNotes } from "@/lib/docs-markdown/src/plain";
import { type MenuItem, collectSections, linkTitles } from "@/lib/docs-markdown/src/sections";
import { blog, changelog, source } from "@/lib/source";
import { absoluteUrl, markdownUrl, siteConfig } from "@/lib/site";

export type Entry = {
  url: string;
  title: string;
  menuTitle?: string;
  description: string;
  file: string;
};

let specDocument: OpenApiDocument | undefined;

function spec() {
  specDocument ??= JSON.parse(
    readFileSync(path.join(process.cwd(), "../../packages/sdk/openapi.json"), "utf8"),
  ) as OpenApiDocument;
  return specDocument;
}

function entriesOf(collection: "docs" | "blog" | "changelog"): Entry[] {
  const loader = collection === "docs" ? source : collection === "blog" ? blog : changelog;
  return loader.getPages().map((page) => ({
    url: page.url,
    title: page.data.title ?? "",
    menuTitle: "navTitle" in page.data ? page.data.navTitle : undefined,
    description: page.data.description ?? "",
    file: path.join(process.cwd(), "content", collection, page.path),
  }));
}

export const docsEntries = () => entriesOf("docs");

export const blogEntries = () => entriesOf("blog").sort((a, b) => (a.url < b.url ? 1 : -1));

export const changelogEntries = () => entriesOf("changelog");

export function isApiReference(url: string) {
  return url.startsWith("/docs/api/");
}

const operationsPattern = /operations=\{(\[[\s\S]*?])\}/;
const cardPattern = /^[ \t]*<Card\s+([^>]*?)\/>/gm;
const attrPattern = /(\w+)=(?:"([^"]*)"|\{"([^"]*)"\})/g;

function readOperations(raw: string) {
  const match = operationsPattern.exec(raw);
  if (!match) {
    return [];
  }
  try {
    return JSON.parse(match[1]) as { path: string; method: string }[];
  } catch {
    return [];
  }
}

export function endpointLabel(file: string) {
  const raw = readFileSync(file, "utf8");
  return readOperations(raw)
    .map((op) => `${op.method.toUpperCase()} ${op.path}`)
    .join(", ");
}

function cardsToList(body: string) {
  return body.replace(cardPattern, (_, attrs: string) => {
    const values: Record<string, string> = {};
    for (const [, key, quoted, braced] of attrs.matchAll(attrPattern)) {
      values[key] = quoted ?? braced;
    }
    const link = `- [${values.title ?? ""}](${values.href ? absoluteUrl(values.href) : ""})`;
    return values.description ? `${link}: ${values.description}` : link;
  });
}

/** Raw MDX turned into plain Markdown an agent can read without a JSX runtime. */
export function toMarkdown(entry: Entry) {
  const raw = readFileSync(entry.file, "utf8");
  const operations = readOperations(raw);

  let body = raw
    .replace(/^---\n[\s\S]*?\n---\n/, "")
    .replace(/^export default function Layout[\s\S]*$/m, "")
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "");

  body = absoluteLinks(widgetNotes(cardsToList(body), absoluteUrl(entry.url)), siteConfig.url)
    .replace(/<\/?Cards>/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  const head = [`# ${entry.title}`];
  if (operations.length > 0) {
    head.push(
      ...operations.flatMap((operation) => [
        "",
        operationMarkdown(spec(), operation, { specUrl: absoluteUrl("/openapi.json") }),
      ]),
    );
  } else if (entry.description) {
    head.push("", entry.description);
  }

  return [`<!-- ${absoluteUrl(entry.url)} -->`, "", ...head, body ? `\n${body}` : ""]
    .join("\n")
    .trim()
    .concat("\n");
}

function listItems(entries: Entry[]) {
  const titles = linkTitles(entries);
  return entries.map((entry, index) => {
    const endpoint = isApiReference(entry.url) ? endpointLabel(entry.file) : "";
    const suffix = endpoint || entry.description;
    const link = `- [${titles[index]}](${markdownUrl(entry.url)})`;
    return suffix ? `${link}: ${suffix}` : link;
  });
}

function section(title: string, entries: Entry[], level = "##") {
  if (entries.length === 0) {
    return [];
  }
  return [`${level} ${title}`, "", ...listItems(entries), ""];
}

type MenuNode = ReturnType<typeof source.getPageTree>["children"][number];

const isApiRoot = (node: MenuNode) => node.type === "folder" && node.root === true;

export function guideSections() {
  const entries = new Map(docsEntries().map((entry) => [entry.url, entry]));
  const nodes = source.getPageTree().children.filter((node) => !isApiRoot(node));
  return collectSections(nodes as MenuItem[], "Documentation", (url) => entries.get(url));
}

export function apiSections() {
  const docs = docsEntries();
  const entries = new Map(docs.map((entry) => [entry.url, entry]));
  const root = source.getPageTree().children.find(isApiRoot);
  const folders = root?.type === "folder" ? root.children : [];
  const listed = new Set<string>();
  const pick = (url: string | undefined) => {
    const entry = url === undefined ? undefined : entries.get(url);
    if (!entry) {
      return [];
    }
    listed.add(entry.url);
    return [entry];
  };

  const groups = folders.flatMap((node) =>
    node.type === "folder"
      ? [
          {
            title: String(node.name),
            entries: [
              ...pick(node.index?.url),
              ...node.children.flatMap((child) => (child.type === "page" ? pick(child.url) : [])),
            ],
          },
        ]
      : [],
  );
  const overview = pick("/docs/api");
  const rest = docs.filter((entry) => isApiReference(entry.url) && !listed.has(entry.url));
  return { overview, groups: [...groups, { title: "Other", entries: rest }] };
}

export function llmsTxt() {
  const api = apiSections();

  return [
    `# ${siteConfig.name}`,
    "",
    `> ${siteConfig.description}`,
    "",
    `The code is ${siteConfig.license}-licensed. The domain logic is in \`@headless-lms/core\` and the HTTP API in \`@headless-lms/server\`. Email, file storage, video hosting and background jobs each go through an adapter, with several providers to choose from. Routes are validated with Zod schemas, and the OpenAPI document and the TypeScript SDK (\`@headless-lms/sdk\`) are generated from those schemas.`,
    "",
    "Append `.md` to any page URL on this site to get the page as Markdown.",
    "",
    ...guideSections().flatMap(({ title, entries }) => section(title, entries)),
    "## API reference",
    "",
    ...listItems(api.overview),
    "",
    ...api.groups.flatMap(({ title, entries }) => section(title, entries, "###")),
    ...section("Blog", blogEntries()),
    "## Changelog",
    "",
    `- [Changelog](${markdownUrl("/docs/changelog")}): New features, improvements, and fixes in ${siteConfig.name}.`,
    "",
    "## Optional",
    "",
    `- [OpenAPI specification](${absoluteUrl("/openapi.json")}): the complete machine-readable API contract.`,
    `- [Full documentation as one file](${absoluteUrl("/llms-full.txt")}): every page inlined.`,
    `- [Source repository](${siteConfig.githubUrl}): issues, releases and the source code.`,
    "",
  ].join("\n");
}

export function llmsFullTxt() {
  const api = apiSections();
  const guides = guideSections().flatMap(({ entries }) => entries);

  return [
    `# ${siteConfig.name}`,
    "",
    `> ${siteConfig.description}`,
    "",
    `Full documentation, blog and changelog for ${siteConfig.name}, concatenated. Canonical site: ${siteConfig.url}`,
    "",
    ...guides.map(toMarkdown),
    ...[...api.overview, ...api.groups.flatMap(({ entries }) => entries)].map(toMarkdown),
    ...blogEntries().map(toMarkdown),
    ...changelogEntries().map(toMarkdown),
  ].join("\n---\n\n");
}
