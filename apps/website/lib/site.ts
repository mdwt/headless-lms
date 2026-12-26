export const siteConfig = {
  name: "Headless LMS",
  tagline: "The API-first platform for building learning systems",
  description:
    "Headless LMS is an open source, self-hosted LMS API for courses, access, progress and communities.",
  url: "https://headless-lms.dev",
  githubUrl: "https://github.com/mdwt/headless-lms",
  installCommand: "npm create headless-lms",
  twitterHandle: "@meiringdw",
  author: "Meiring de Wet",
  license: "MIT",
  repo: "mdwt/headless-lms",
  forcedTheme: "light" as "light" | "dark" | undefined,
};

export const primaryNav = [
  { title: "Docs", href: "/docs" },
  { title: "API", href: "/docs/api" },
  { title: "Blog", href: "/blog" },
];

export function absoluteUrl(path: string) {
  return `${siteConfig.url}${path}`;
}

export function markdownUrl(path: string) {
  return absoluteUrl(`${path}.md`);
}
