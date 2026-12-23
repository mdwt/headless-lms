// @vitest-environment jsdom
import postcss, { type Container } from "postcss";
import { act } from "react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { compile } from "tailwindcss";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SCENARIOS } from "../../lib/video-pricing/src/scenarios";
import { fromScenario, writeState } from "../../lib/video-pricing/src/state";
import { VideoPricingCalculator } from "./calculator";

const DEFAULT_ORDER = [
  "bunny-volume",
  "mux-basic",
  "mux-plus",
  "bunny-standard",
  "cloudflare",
  "mediaconvert",
  "r2",
  "s3-cloudfront",
];
const LINK_ORDER = [
  "bunny-volume",
  "mediaconvert",
  "mux-basic",
  "mux-plus",
  "bunny-standard",
  "cloudflare",
  "r2",
  "s3-cloudfront",
];
const LINK_STATUS =
  "Cheapest adaptive host: Bunny Volume, $595.35 a month. Cheapest file storage: Cloudflare R2, $39.78 a month.";

let page: HTMLElement;
let root: Root | undefined;
const animate = vi.fn(() => ({ cancel: () => {} }));

function linkTo(id: string): string {
  const scenario = SCENARIOS.find((entry) => entry.id === id)!;
  return `/?${writeState({ ...fromScenario(scenario), cloudFrontBilling: "flat-rate" }, "")}`;
}

function readableByJsdom(selector: string): string {
  return selector
    .replace(/:where\(([^()]*)\)/g, "$1")
    .replace(/^:is\((.*) > \*\)$/, "$1 > *")
    .replace(/^(.*?):is\((\S+) \*\)/, "$2 $1");
}

function flatten(container: Container, parent = ""): string {
  return (container.nodes ?? [])
    .map((node) => {
      if (node.type === "decl") {
        return `${parent} { ${node.toString()} }`;
      }
      return node.type === "rule"
        ? flatten(node, readableByJsdom(node.selector).replaceAll("&", parent))
        : "";
    })
    .join("\n");
}

async function hidingStyles(markup: HTMLElement): Promise<string> {
  const classes = Array.from(markup.querySelectorAll("[class]")).flatMap((element) =>
    Array.from(element.classList),
  );
  const { build } = await compile("@tailwind utilities;");
  const hiding = classes.filter((name) => /(^|:)(invisible|hidden)$/.test(name));
  return flatten(postcss.parse(build(hiding)));
}

async function openPrerendered(address: string) {
  window.history.replaceState(null, "", address);
  page.innerHTML = renderToString(<VideoPricingCalculator />);
  const style = document.head.appendChild(document.createElement("style"));
  style.textContent = await hidingStyles(page);
  for (const prerendered of page.querySelectorAll("script")) {
    const script = document.createElement("script");
    script.textContent = prerendered.textContent;
    prerendered.replaceWith(script);
  }
}

async function hydrate() {
  await act(async () => {
    root = hydrateRoot(page, <VideoPricingCalculator />);
  });
}

function isShown(element: Element): boolean {
  if (element.closest("script, style, noscript")) {
    return false;
  }
  for (let box: Element | null = element; box; box = box.parentElement) {
    if (getComputedStyle(box).display === "none") {
      return false;
    }
  }
  return getComputedStyle(element).visibility !== "hidden";
}

function readable(): string {
  return Array.from(page.querySelectorAll("*"))
    .filter(isShown)
    .flatMap((element) => [
      ...Array.from(element.childNodes)
        .filter((node) => node.nodeType === Node.TEXT_NODE)
        .map((node) => node.textContent),
      element.getAttribute("aria-label"),
      element.getAttribute("aria-valuetext"),
      element instanceof HTMLInputElement ? element.value : null,
    ])
    .filter(Boolean)
    .join(" ");
}

function spokenRow(id: string): string {
  const trigger = page.querySelector(`[data-row="${id}"] button`)!.cloneNode(true) as Element;
  trigger.querySelectorAll('[aria-hidden="true"]').forEach((element) => element.remove());
  const texts: string[] = [];
  const walker = document.createTreeWalker(trigger, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    texts.push(walker.currentNode.textContent ?? "");
  }
  return texts
    .join(" ")
    .replace(/\s+/g, " ")
    .replace(/ ([,.])/g, "$1")
    .trim();
}

const order = () =>
  Array.from(page.querySelectorAll<HTMLElement>("[data-row]"), (row) => row.dataset.row);
const status = () => page.querySelector('[role="status"]')?.textContent;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    "DOMMatrix",
    class {
      m42 = 0;
    },
  );
  Element.prototype.animate = animate as unknown as Element["animate"];
  vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (
    this: HTMLElement,
  ) {
    return Array.from(this.parentElement?.children ?? []).indexOf(this) * 50;
  });
  page = document.body.appendChild(document.createElement("div"));
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
  document.head.replaceChildren();
  animate.mockClear();
  Reflect.deleteProperty(Element.prototype, "animate");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("a shared link", () => {
  it("shows nothing of the default estimate before the address is read", async () => {
    await openPrerendered(linkTo("large-academy"));
    expect(readable()).toBe("Reading the estimate in this link.");
  });

  it("shows its own figures, row order and status once the address is read", async () => {
    await openPrerendered(linkTo("large-academy"));
    await hydrate();

    const text = readable();
    expect(text).toContain("Cheapest adaptive host $595.35 Bunny Volume");
    expect(text).not.toContain("$40.92");
    expect(text).not.toContain("Reading the estimate");
    expect(order()).toEqual(LINK_ORDER);
    expect(status()).toBe(LINK_STATUS);
  });

  it("puts its rows in place without a move, and moves them on a later change", async () => {
    await openPrerendered(linkTo("large-academy"));
    await hydrate();
    expect(animate).not.toHaveBeenCalled();

    const preset = Array.from(page.querySelectorAll("button")).find((button) =>
      button.textContent?.startsWith("Growing school"),
    );
    await act(async () => preset?.click());
    expect(animate).toHaveBeenCalled();
  });
});

describe("an address without an estimate", () => {
  it("shows the default estimate before and after it is read", async () => {
    await openPrerendered("/?utm_source=newsletter");
    expect(readable()).toContain("$40.92");
    expect(order()).toEqual(DEFAULT_ORDER);
    const row = page.querySelector("[data-row]");

    await hydrate();
    expect(readable()).toContain("$40.92");
    expect(page.querySelector("[data-row]")).toBe(row);
  });
});

describe("a row's spoken name", () => {
  it("ends the rates of a priced row before its offer", async () => {
    await openPrerendered("/");
    await hydrate();
    expect(spokenRow("s3-cloudfront")).toBe(
      "S3 + CloudFront, $1,067.38 a month, $0.427 per student, $4.744 per 1,000 min. It would be $20.77 a month on CloudFront's flat-rate Pro plan.",
    );
  });

  it("goes from the note of a row without a price to its offer with one full stop", async () => {
    await openPrerendered("/?students=2000000&cloudfront=flat-rate");
    await hydrate();
    expect(spokenRow("s3-cloudfront")).toBe(
      "S3 + CloudFront, No published price. This is 10,547 TB a month. CloudFront's largest published flat-rate plan covers 600 TB, so there is no published price. AWS quotes a custom one. It would be $297,563.03 a month on CloudFront pay as you go.",
    );
  });
});
