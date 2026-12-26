import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DocsBody, DocsDescription, DocsPage, DocsTitle } from "fumadocs-ui/layouts/docs/page";
import { createRelativeLink } from "fumadocs-ui/mdx";
import { getBreadcrumbItems } from "fumadocs-core/breadcrumb";
import { findNeighbour, type Root } from "fumadocs-core/page-tree";
import { source } from "@/lib/source";
import { openapi } from "@/lib/openapi";
import { OpenAPIPage } from "@/components/api-page";
import type { OpenAPIPageProps_Preloaded } from "fumadocs-openapi/ui";
import { getMDXComponents } from "@/components/mdx";
import { siteConfig } from "@/lib/site";
import { pageMetadata } from "@/lib/metadata";
import { breadcrumbs, jsonLdProps, techArticle } from "@/lib/structured-data";

type Props = {
  params: Promise<{ slug?: string[] }>;
};

function trailFor(slug: string[] = []) {
  const trail = [{ name: "Docs", url: "/docs" }];
  if (slug.length === 0) {
    return trail;
  }
  if (slug[0] !== "api") {
    const pageUrl = `/docs/${slug.join("/")}`;
    const items = getBreadcrumbItems(pageUrl, source.getPageTree(), { includePage: true });
    return [
      ...trail,
      ...items.flatMap((item) => (item.url ? [{ name: String(item.name), url: item.url }] : [])),
    ];
  }
  let url = "/docs";
  for (const segment of slug) {
    url = `${url}/${segment}`;
    const page = source.getPageByHref(url);
    if (page) {
      trail.push({ name: page.page.data.title, url });
    }
  }
  return trail;
}

function sectionTree(pageUrl: string): Root {
  const tree = source.getPageTree();
  const api = tree.children.find((node) => node.type === "folder" && node.root);
  if (api?.type === "folder" && `${pageUrl}/`.startsWith("/docs/api/")) {
    return { name: api.name, children: [...(api.index ? [api.index] : []), ...api.children] };
  }
  return { ...tree, children: tree.children.filter((node) => node !== api) };
}

function footerItems(pageUrl: string) {
  const { previous, next } = findNeighbour(sectionTree(pageUrl), pageUrl);
  const titled = (item: typeof next) =>
    item && {
      url: item.url,
      name: source.getPageByHref(item.url)?.page.data.title ?? item.name,
    };
  return { previous: titled(previous), next: titled(next) };
}

export default async function Page(props: Props) {
  const params = await props.params;
  const page = source.getPage(params.slug);
  if (!page) {
    notFound();
  }

  const MDX = page.data.body;

  return (
    <DocsPage toc={page.data.toc} full={page.data.full} footer={{ items: footerItems(page.url) }}>
      <script {...jsonLdProps(breadcrumbs(trailFor(params.slug)))} />
      <script
        {...jsonLdProps(
          techArticle({
            title: page.data.metaTitle ?? page.data.title,
            description: page.data.metaDescription ?? page.data.description,
            url: page.url,
          }),
        )}
      />
      <DocsTitle>{page.data.title}</DocsTitle>
      <DocsDescription>{page.data.description}</DocsDescription>
      <DocsBody>
        <MDX
          components={getMDXComponents({
            a: createRelativeLink(source, page),
            OpenAPIPage: async (props: Omit<OpenAPIPageProps_Preloaded, "preloaded">) => (
              <OpenAPIPage {...await openapi.preloadOpenAPIPage(page)} {...props} />
            ),
          })}
        />
      </DocsBody>
    </DocsPage>
  );
}

export async function generateStaticParams() {
  return source.generateParams();
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const params = await props.params;
  const page = source.getPage(params.slug);
  if (!page) {
    notFound();
  }

  return pageMetadata({
    title: page.data.metaTitle ?? page.data.title,
    description:
      page.data.metaDescription ??
      page.data.description ??
      `${page.data.title}. ${siteConfig.name} documentation.`,
    path: page.url,
    type: "article",
    markdown: `${page.url}.md`,
  });
}
