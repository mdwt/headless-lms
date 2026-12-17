// Logging adapter — implements the core Logger port over pino. One root
// instance per process: the container creates it, Fastify reuses it via
// `loggerInstance`, and every component gets a child bound with { name }.
import { pino, stdSerializers, type DestinationStream, type Logger as PinoInstance } from "pino";
import type { Logger } from "@headless-lms/core/shared/ports";
import { requestLogContext } from "./request-context.js";

export { requestLogContext, type RequestLogContext } from "./request-context.js";
export type { PinoInstance };

export type LogLevel = "debug" | "info" | "warn" | "error";

const MAX_LOG_STRING = 256;

export function clipLogString(value: string): string {
  return value.length <= MAX_LOG_STRING ? value : `${value.slice(0, MAX_LOG_STRING - 1)}…`;
}

function loggableObject(value: object): unknown {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? "Invalid Date" : value.toISOString();
  }
  if (value instanceof URL) {
    return clipLogString(value.href);
  }
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) {
    return `[${value.byteLength} bytes]`;
  }
  if (value instanceof Map) {
    return Object.fromEntries([...value.entries()].map(([key, item]) => [String(key), item]));
  }
  if (value instanceof Set) {
    return [...value];
  }
  return value;
}

function clipLogValue(value: unknown, depth: number): unknown {
  if (typeof value === "string") {
    return clipLogString(value);
  }
  if (value instanceof Error) {
    return value;
  }
  if (depth <= 0 || value === null || typeof value !== "object") {
    return value;
  }
  const loggable = loggableObject(value);
  if (loggable !== value) {
    return clipLogValue(loggable, depth);
  }
  if (Array.isArray(value)) {
    return value.map((item) => clipLogValue(item, depth - 1));
  }
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, item]) => [
      key,
      clipLogValue(item, depth - 1),
    ]),
  );
}

function clipMeta(meta: Record<string, unknown> | undefined): Record<string, unknown> {
  return (clipLogValue(meta ?? {}, 6) ?? {}) as Record<string, unknown>;
}

function clipLoggedField(key: string, item: unknown, depth: number): unknown {
  if (
    (key === "err" || key === "req" || key === "res") &&
    item !== null &&
    typeof item === "object"
  ) {
    return item;
  }
  return clipLogged(item, depth);
}

function clipLogged(value: unknown, depth: number): unknown {
  if (typeof value === "string") {
    return clipLogString(value);
  }
  if (value instanceof Error || depth <= 0 || value === null || typeof value !== "object") {
    return value;
  }
  const loggable = loggableObject(value);
  if (loggable !== value) {
    return clipLogged(loggable, depth);
  }
  if (Array.isArray(value)) {
    return value.map((item) => clipLogged(item, depth - 1));
  }
  const record = value as Record<string, unknown>;
  if (typeof record.setHeader === "function") {
    return value;
  }
  if (record.method && record.headers && record.socket) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(record).map(([key, item]) => [key, clipLoggedField(key, item, depth - 1)]),
  );
}

export class PinoLogger implements Logger {
  constructor(private readonly instance: PinoInstance) {}

  debug(msg: string, meta?: Record<string, unknown>): void {
    this.instance.debug(clipMeta(meta), clipLogString(msg));
  }
  info(msg: string, meta?: Record<string, unknown>): void {
    this.instance.info(clipMeta(meta), clipLogString(msg));
  }
  warn(msg: string, meta?: Record<string, unknown>): void {
    this.instance.warn(clipMeta(meta), clipLogString(msg));
  }
  error(msg: string, meta?: Record<string, unknown>): void {
    this.instance.error(clipMeta(meta), clipLogString(msg));
  }
  child(bindings: Record<string, unknown>): Logger {
    return new PinoLogger(this.instance.child(clipMeta(bindings)));
  }
}

interface LoggedRequest {
  method?: string;
  ip?: string;
  routeOptions?: { url?: string };
}

/** The HTTP access-log shape: the route pattern, never the raw path or query (tokens live there). */
function requestSerializer(req: LoggedRequest): Record<string, unknown> {
  return { method: req.method, route: req.routeOptions?.url, remoteAddress: req.ip };
}

interface LoggedReply {
  statusCode?: number;
  request?: LoggedRequest;
}

function responseSerializer(reply: LoggedReply): Record<string, unknown> {
  return {
    statusCode: reply.statusCode,
    method: reply.request?.method,
    route: reply.request?.routeOptions?.url,
  };
}

const SECRET_KEYS = [
  "authorization",
  "Authorization",
  "cookie",
  "Cookie",
  '["set-cookie"]',
  '["Set-Cookie"]',
  '["x-api-key"]',
  '["X-Api-Key"]',
  "apiKey",
  "token",
  "accessToken",
  "refreshToken",
  "idToken",
  "password",
  "clientSecret",
] as const;

const REDACTED_PATHS = SECRET_KEYS.flatMap((key) => {
  const field = key.startsWith("[") ? key : `.${key}`;
  return [
    key,
    `*${field}`,
    `headers${field}`,
    `*.headers${field}`,
    `details[*]${field}`,
    `details[*].headers${field}`,
  ];
});

const HTTP_TRANSPORT_KEYS = ["config", "request", "response", "headers"] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object";
}

function stripHttpTransport(value: Record<string, unknown>): void {
  for (const key of HTTP_TRANSPORT_KEYS) {
    delete value[key];
  }
}

function httpStatus(err: object): number | undefined {
  const response = (err as { response?: { status?: unknown } }).response;
  return typeof response?.status === "number" ? response.status : undefined;
}

function serializeError(err: Error): Record<string, unknown> {
  const status = httpStatus(err);
  const out = stdSerializers.err(err) as Record<string, unknown>;
  stripHttpTransport(out);
  if (isRecord(out.cause)) {
    const cause = { ...out.cause };
    stripHttpTransport(cause);
    out.cause = cause;
  }
  if (status !== undefined) {
    out.status = status;
  }
  return out;
}

function errorSerializer(err: Error): Record<string, unknown> {
  const serialized = serializeError(err);
  return {
    ...serialized,
    ...(typeof serialized.message === "string" && { message: clipLogString(serialized.message) }),
    ...(typeof serialized.stack === "string" &&
      serialized.stack.length > 1024 && { stack: `${serialized.stack.slice(0, 1023)}…` }),
  };
}

/** The process-wide root: JSON lines, Error serialization under `err`.
 *  `destination` exists for tests; omitted → stdout. */
export function createRootLogger(
  level: LogLevel,
  destination?: DestinationStream,
): { instance: PinoInstance; logger: Logger } {
  const instance = pino(
    {
      level,
      redact: { paths: [...REDACTED_PATHS], censor: "[redacted]" },
      serializers: { err: errorSerializer, req: requestSerializer, res: responseSerializer },
      hooks: {
        logMethod(args, method) {
          method.apply(this, args.map((arg) => clipLogged(arg, 6)) as typeof args);
        },
      },
      // Ambient request correlation (reqId/orgId); call-site meta wins on clash.
      mixin: (_object, _level, logger) => {
        const context = requestLogContext.current();
        for (const key of Object.keys(logger.bindings())) {
          delete context[key];
        }
        return context;
      },
    },
    destination,
  );
  return { instance, logger: new PinoLogger(instance) };
}
