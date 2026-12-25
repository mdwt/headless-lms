import type { Metadata } from "next";
import { DocsBody, DocsDescription, DocsPage, DocsTitle } from "fumadocs-ui/layouts/docs/page";
import { changelog } from "@/lib/source";
import { getMDXComponents } from "@/components/mdx";
import { absoluteUrl, siteConfig } from "@/lib/site";
import { pageMetadata } from "@/lib/metadata";
import { breadcrumbs, jsonLdProps } from "@/lib/structured-data";

const path = "/docs/changelog";
const description = `Release notes for ${siteConfig.name}: new features, improvements, and fixes, newest first.`;

export const metadata: Metadata = pageMetadata({
  title: "Changelog",
  description,
  path,
  markdown: `${path}.md`,
});

const dateFormat = new Intl.DateTimeFormat("en-US", {
  year: "numeric",
  month: "long",
  day: "numeric",
});

export default function ChangelogPage() {
  const entries = [...changelog.getPages()].sort(
    (a, b) => new Date(b.data.date).getTime() - new Date(a.data.date).getTime(),
  );

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    "@id": absoluteUrl(path),
    name: `${siteConfig.name} Changelog`,
    description,
    url: absoluteUrl(path),
    inLanguage: "en",
    isPartOf: { "@id": absoluteUrl("/#website") },
    hasPart: entries.map((entry) => ({
      "@type": "Article",
      headline: entry.data.title,
      description: entry.data.description,
      datePublished: entry.data.date,
      url: absoluteUrl(`${path}#${entry.slugs[0]}`),
    })),
  };

  return (
    <DocsPage
      toc={entries.map((entry) => ({
        title: entry.data.title,
        url: `#${entry.slugs[0]}`,
        depth: 2,
      }))}
    >
      <script {...jsonLdProps(jsonLd)} />
      <script
        {...jsonLdProps(
          breadcrumbs([
            { name: "Docs", url: "/docs" },
            { name: "Changelog", url: path },
          ]),
        )}
      />
      <DocsTitle>Changelog</DocsTitle>
      <DocsDescription>New features, improvements, and fixes in Headless LMS.</DocsDescription>
      <DocsBody>
        {entries.map((entry) => {
          const MDX = entry.data.body;
          return (
            <article key={entry.url}>
              <h2 id={entry.slugs[0]}>{entry.data.title}</h2>
              <p className="text-sm text-muted-foreground">
                <time dateTime={entry.data.date}>
                  {dateFormat.format(new Date(entry.data.date))}
                </time>
              </p>
              <MDX components={getMDXComponents()} />
            </article>
          );
        })}
      </DocsBody>
    </DocsPage>
  );
}
