import "server-only";

/**
 * Shared plumbing for server-side SDK reads: the per-call header bag carrying
 * the visitor's cookie, domain and IP address. Importing it configures the SDK
 * through `server-sdk.ts`.
 *
 * The SDK `client` is a module-level singleton shared across all concurrent
 * requests, so the cookie is threaded per-call via the `headers` option — never
 * `client.setConfig` with request state (which would leak cookies between users).
 */
import { cookies, headers } from "next/headers";

import "./server-sdk";
import { visitorHeaders } from "./visitor";

/**
 * Per-call header bag: forwards the session cookie, with the visitor's domain as
 * `Origin` and their IP address as `X-Forwarded-For`. The org the request is
 * scoped to rides in the session itself (better-auth `activeOrganizationId`,
 * stamped at login from the domain) — the API reads it there, and answers 401
 * when the domain belongs to another organization.
 */
export async function authHeaders(): Promise<{ headers: Record<string, string> }> {
  return {
    headers: { cookie: (await cookies()).toString(), ...visitorHeaders(await headers()) },
  };
}
