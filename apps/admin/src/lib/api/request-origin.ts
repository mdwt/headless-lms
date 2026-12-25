function firstHeader(value: string | null): string | null {
  const head = value?.split(",")[0]?.trim();
  return head ? head : null;
}

function asWebOrigin(value: string | null | undefined): string | null {
  if (!value || !URL.canParse(value)) {
    return null;
  }
  const url = new URL(value);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return null;
  }
  if (url.hostname.includes("*")) {
    return null;
  }
  return url.origin;
}

function protoFor(host: string, forwarded: string | null): string {
  const explicit = firstHeader(forwarded);
  if (explicit === "http" || explicit === "https") {
    return explicit;
  }
  const name = host.replace(/:\d+$/, "").replace(/^\[|\]$/g, "");
  if (name === "localhost" || name === "127.0.0.1" || name === "::1") {
    return "http";
  }
  return "https";
}

export function adminRequestOrigin(
  incoming: { get(name: string): string | null },
  configured: string | undefined,
): string | undefined {
  const stated = asWebOrigin(incoming.get("origin"));
  if (stated) {
    return stated;
  }
  const host = firstHeader(incoming.get("x-forwarded-host")) ?? firstHeader(incoming.get("host"));
  if (host) {
    const built = asWebOrigin(`${protoFor(host, incoming.get("x-forwarded-proto"))}://${host}`);
    if (built) {
      return built;
    }
  }
  return asWebOrigin(configured) ?? undefined;
}
