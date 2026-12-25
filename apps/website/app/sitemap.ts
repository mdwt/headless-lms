import type { MetadataRoute } from "next";
import { docsEntries } from "@/lib/llms";
import { absoluteUrl } from "@/lib/site";
import { blog, changelog } from "@/lib/source";

function latest(dates: string[]) {
  return dates.sort().at(-1);
}

export default function sitemap(): MetadataRoute.Sitemap {
  const docs = docsEntries().map((entry) => ({
    url: absoluteUrl(entry.url),
    changeFrequency: "weekly" as const,
    priority: entry.url === "/docs" ? 0.9 : 0.8,
  }));

  const posts = blog.getPages().map((post) => ({
    url: absoluteUrl(post.url),
    lastModified: post.data.date,
    changeFrequency: "monthly" as const,
    priority: 0.7,
  }));

  return [
    {
      url: absoluteUrl("/"),
      changeFrequency: "weekly",
      priority: 1,
    },
    {
      url: absoluteUrl("/blog"),
      lastModified: latest(posts.map((post) => post.lastModified)),
      changeFrequency: "weekly",
      priority: 0.8,
    },
    {
      url: absoluteUrl("/docs/changelog"),
      lastModified: latest(changelog.getPages().map((entry) => entry.data.date)),
      changeFrequency: "weekly",
      priority: 0.7,
    },
    ...docs,
    ...posts,
  ];
}
