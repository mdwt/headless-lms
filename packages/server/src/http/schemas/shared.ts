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

export const PayloadTooLargeBody = ErrorBody.describe(
  'The request body is larger than 1 MiB (1,048,576 bytes). Nothing was changed.',
);

export const UnsupportedMediaTypeBody = ErrorBody.describe(
  'The request has a body in a content type the API does not read, such as `application/xml`. Send the body as `application/json`. Nothing was changed.',
);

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

export function queryNumber<T extends z.ZodType<number, number | undefined>>(schema: T) {
  return z.preprocess(
    (value) => (typeof value === 'string' && value.trim().length > 0 ? Number(value) : value),
    schema,
  );
}

/** Page position only, for lists that take no search or sort. */
export const PageQuery = z
  .object({
    page: queryNumber(z.number().int().min(1).default(1)).describe(
      'The page to return, counted from 1.',
    ),
    pageSize: queryNumber(z.number().int().min(1).max(100).default(20)).describe(
      'Rows per page, 1 to 100; 20 unless given.',
    ),
  })
  .strict();
export type PageQuery = z.infer<typeof PageQuery>;

/**
 * Common list query for page-based collections. `queryNumber` because query-string
 * values arrive as strings; defaults make the params optional for callers.
 */
export const ListQuery = z
  .object({
    page: queryNumber(z.number().int().min(1).default(1)).describe(
      'The page to return, counted from 1.',
    ),
    pageSize: queryNumber(z.number().int().min(1).max(100).default(20)).describe(
      'Rows per page, 1 to 100; 20 unless given.',
    ),
    search: z
      .string()
      .trim()
      .max(200)
      .optional()
      .describe('Keeps the rows whose text fields contain this, ignoring case.'),
    sort: z
      .string()
      .optional()
      .describe(
        'The field to sort by, with `-` in front for descending, such as `-updatedAt`; the route lists its keys.',
      ),
  })
  .strict();
export type ListQuery = z.infer<typeof ListQuery>;

/** A filter that keeps several values: repeat the parameter, or separate the values with commas. */
const booleanText = z.stringbool();

function readBoolean(value: unknown): unknown {
  if (typeof value !== 'string') {
    return value;
  }
  const parsed = booleanText.safeParse(value);
  return parsed.success ? parsed.data : value;
}

export function queryBoolean() {
  return z.preprocess(readBoolean, z.boolean());
}

export function queryTrue() {
  return z.preprocess(readBoolean, z.literal(true));
}

function splitEach(value: unknown): unknown {
  return Array.isArray(value)
    ? value.flatMap((part) =>
        typeof part === 'string'
          ? part
              .split(',')
              .map((piece) => piece.trim())
              .filter((piece) => piece.length > 0)
          : [part],
      )
    : value;
}

export function manyOf<T extends z.ZodType<string, string>>(item: T, max = 20) {
  return z.preprocess(
    splitEach,
    z
      .union([z.string().max(2000), z.array(item).max(max)])
      .transform((value) => [
        ...new Set(
          (Array.isArray(value) ? value : value.split(','))
            .map((part) => part.trim())
            .filter((part) => part.length > 0),
        ),
      ])
      .pipe(z.array(item).min(1).max(max)),
  );
}

export function repeatedOf<T extends z.ZodType<string, string>>(item: T, max = 20) {
  return z.preprocess(
    (value) => (typeof value === 'string' ? [value] : value),
    z
      .array(item)
      .min(1)
      .max(max)
      .transform((values) => [...new Set(values)]),
  );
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
