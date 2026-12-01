// Shared contract primitives reused across resource contracts.
import { z } from 'zod';

/** Fails typecheck when a schema and its domain type drift apart. */
export type Matches<A, _B extends A> = true;

/** Uniform error envelope returned by every non-2xx response. */
export const ErrorBody = z.object({
  error: z.string(),
  message: z.string().optional(),
  /** Server-side correlation id — quote it to find the matching API log line. */
  requestId: z.string().optional(),
});
export type ErrorBody = z.infer<typeof ErrorBody>;

/** A 400 from request validation: `message` names the first problem, `issues` lists them all. */
export const ValidationErrorBody = ErrorBody.extend({
  issues: z
    .array(
      z.object({
        path: z.string().describe('Where in the request, such as `body.topics[1].name`'),
        message: z.string(),
      }),
    )
    .optional(),
});
export type ValidationErrorBody = z.infer<typeof ValidationErrorBody>;

export const UnavailableErrorBody = ErrorBody.extend({
  details: z
    .record(z.string(), z.string())
    .optional()
    .describe('Ids of what the request left behind, such as the post kept as a draft'),
});
export type UnavailableErrorBody = z.infer<typeof UnavailableErrorBody>;

type RefusalStatus = 400 | 403 | 404 | 409 | 413 | 415 | 422 | 429 | 502 | 503;
type RefusalBodies<S extends RefusalStatus> = {
  [K in S]: K extends 400 | 422
    ? typeof ValidationErrorBody
    : K extends 503
      ? typeof UnavailableErrorBody
      : typeof ErrorBody;
};

/** Response schemas for the refusals a route can answer. A 400 keeps the validation `issues`. */
export function refusals<S extends RefusalStatus>(...statuses: S[]): RefusalBodies<S> {
  return Object.fromEntries(
    statuses.map((status) => [
      status,
      status === 400 || status === 422
        ? ValidationErrorBody
        : status === 503
          ? UnavailableErrorBody
          : ErrorBody,
    ]),
  ) as RefusalBodies<S>;
}

/** An RFC 3339 date-time in a request, such as `2026-10-29T12:00:00Z`, read as a Date. */
export const DateTimeInput = z.iso.datetime({ offset: true }).pipe(z.coerce.date());

/** Page position only, for lists that take no search or sort. */
export const PageQuery = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();
export type PageQuery = z.infer<typeof PageQuery>;

/**
 * Common list query for page-based collections. `z.coerce` because query-string
 * values arrive as strings; defaults make the params optional for callers.
 */
export const ListQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(200).optional(),
  /** Sort field, optionally prefixed with `-` for descending (e.g. `-updatedAt`). */
  sort: z.string().optional(),
});
export type ListQuery = z.infer<typeof ListQuery>;

/** A filter that keeps several values: repeat the parameter, or separate the values with commas. */
export function manyOf<T extends z.ZodType<string, string>>(item: T, max = 20) {
  return z
    .union([z.string().max(2000), z.array(z.string().max(200)).max(max)])
    .transform((value) => [
      ...new Set(
        (Array.isArray(value) ? value : value.split(','))
          .map((part) => part.trim())
          .filter((part) => part.length > 0),
      ),
    ])
    .pipe(z.array(item).min(1).max(max));
}

/** Wrap a row schema into the standard paginated envelope. */
export function paginated<T extends z.ZodTypeAny>(row: T) {
  return z.object({
    rows: z.array(row),
    total: z.number().int(),
    page: z.number().int(),
    pageSize: z.number().int(),
  });
}

/** Mirrors UserProfile in @headless-lms/core/types — keyed on the auth user id. */
export const UserProfileSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  image: z.string().nullable(),
});
export type UserProfileSchema = z.infer<typeof UserProfileSchema>;

export const OrgUserProfileSchema = z.object({
  id: z.string(),
  firstName: z.string().nullable(),
  lastName: z.string().nullable(),
  email: z
    .string()
    .nullable()
    .describe("An invited person's email is the one on the organization's own invite."),
  image: z.string().nullable(),
});
export type OrgUserProfileSchema = z.infer<typeof OrgUserProfileSchema>;
