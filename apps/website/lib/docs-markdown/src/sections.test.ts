import { describe, expect, it } from "vitest";
import { type MenuItem, collectSections, linkTitles } from "./sections";

const page = (url: string): MenuItem => ({ type: "page", url });
const find = (url: string) => (url === "/missing" ? undefined : url);

describe("collectSections", () => {
  it("a section's own pages come under one heading, before its folders", () => {
    const menu: MenuItem[] = [
      { type: "separator", name: "Getting started" },
      page("/intro"),
      { type: "separator", name: "Self-hosting" },
      page("/self-hosting"),
      {
        type: "folder",
        name: "Database providers",
        index: { url: "/database" },
        children: [page("/neon")],
      },
      page("/domains"),
      { type: "folder", name: "Email providers", children: [page("/resend")] },
      page("/settings"),
      { type: "separator", name: "Concepts" },
      page("/architecture"),
    ];

    expect(collectSections(menu, "Documentation", find)).toEqual([
      { title: "Getting started", entries: ["/intro"] },
      { title: "Self-hosting", entries: ["/self-hosting", "/domains", "/settings"] },
      { title: "Self-hosting: Database providers", entries: ["/database", "/neon"] },
      { title: "Self-hosting: Email providers", entries: ["/resend"] },
      { title: "Concepts", entries: ["/architecture"] },
    ]);
  });

  it("pages before the first separator use the given title, and nested folders extend the heading", () => {
    const menu: MenuItem[] = [
      page("/a"),
      {
        type: "folder",
        name: "Files",
        children: [{ type: "folder", name: "S3", children: [page("/s3")] }],
      },
    ];

    expect(collectSections(menu, "Documentation", find)).toEqual([
      { title: "Documentation", entries: ["/a"] },
      { title: "Documentation: Files: S3", entries: ["/s3"] },
    ]);
  });

  it("two separators with the same name make one section, and unknown pages are left out", () => {
    const menu: MenuItem[] = [
      { type: "separator", name: "API" },
      page("/keys"),
      { type: "separator", name: "MCP" },
      page("/missing"),
      { type: "separator", name: "API" },
      page("/webhooks"),
    ];

    expect(collectSections(menu, "Documentation", find)).toEqual([
      { title: "API", entries: ["/keys", "/webhooks"] },
    ]);
  });
});

describe("linkTitles", () => {
  it("uses the page title, and the menu title only where two pages share a title", () => {
    expect(
      linkTitles([
        { title: "Overview", menuTitle: "Video overview" },
        { title: "Overview" },
        { title: "Self-hosting Headless LMS", menuTitle: "Overview" },
      ]),
    ).toEqual(["Video overview", "Overview", "Self-hosting Headless LMS"]);
  });
});
