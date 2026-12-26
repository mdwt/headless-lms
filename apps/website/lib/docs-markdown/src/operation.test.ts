import { describe, expect, it } from "vitest";
import { type OpenApiDocument, operationMarkdown } from "./operation";

const specUrl = "https://example.test/openapi.json";

const error = {
  description: "Default Response",
  content: {
    "application/json": {
      schema: {
        type: "object",
        properties: { error: { type: "string" }, message: { type: "string" } },
        required: ["error"],
      },
    },
  },
};

const document: OpenApiDocument = {
  components: {
    schemas: {
      JsonValue: {
        anyOf: [
          { type: "string" },
          { type: "array", items: { $ref: "#/components/schemas/JsonValue" } },
        ],
        nullable: true,
      },
    },
  },
  paths: {
    "/api/courses/{courseId}": {
      patch: {
        operationId: "updateCourse",
        description: "Changes the fields sent.",
        parameters: [
          {
            name: "courseId",
            in: "path",
            required: true,
            description: "The course id.",
            schema: { type: "string", minLength: 1 },
          },
          {
            name: "status",
            in: "query",
            description: "Keeps a | b.",
            schema: {
              anyOf: [
                { type: "string", maxLength: 2000 },
                {
                  type: "array",
                  maxItems: 20,
                  items: { type: "string", enum: ["draft", "published"] },
                },
              ],
            },
          },
          {
            name: "pageSize",
            in: "query",
            schema: { type: "integer", minimum: 1, maximum: 100, default: 20 },
          },
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["title"],
                properties: {
                  title: { type: "string", minLength: 1, maxLength: 200 },
                  description: { type: "string", maxLength: 5000, default: "" },
                  startsAt: {
                    type: "string",
                    format: "date-time",
                    pattern: "^\\d{4}",
                    nullable: true,
                    description: "Null clears\nit.",
                  },
                  extra: {
                    allOf: [{ $ref: "#/components/schemas/JsonValue" }],
                    description: "Free JSON.",
                  },
                  seats: { type: "integer", minimum: 0, maximum: 9007199254740991 },
                },
              },
            },
          },
        },
        responses: {
          "200": {
            description: "Default Response",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["id", "status", "settings", "counts"],
                  properties: {
                    id: { type: "string", minLength: 1 },
                    status: {
                      type: "string",
                      enum: ["draft", "published"],
                      description: "The state.",
                    },
                    thumbnailUrl: { type: "string", nullable: true },
                    counts: { type: "object", additionalProperties: { type: "integer" } },
                    settings: {
                      type: "object",
                      required: ["comments"],
                      properties: {
                        comments: {
                          type: "object",
                          required: ["policy"],
                          properties: {
                            policy: {
                              type: "object",
                              properties: {
                                review: { type: "boolean" },
                                threads: { type: "boolean" },
                              },
                            },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          "400": {
            description: "Default Response",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: { error: { type: "string" }, issues: { type: "array", items: {} } },
                },
              },
            },
          },
          "401": error,
          "404": error,
          "413": { ...error, description: "The body is larger than 1 MiB." },
        },
      },
    },
    "/api/assets": {
      post: {
        responses: {
          "201": {
            description: "The ticket.",
            content: {
              "application/json": {
                schema: {
                  oneOf: [
                    {
                      type: "object",
                      description: "One PUT",
                      required: ["uploadUrl", "protocol"],
                      properties: {
                        uploadUrl: { type: "string" },
                        protocol: { type: "string", enum: ["put"] },
                      },
                    },
                    {
                      type: "object",
                      required: ["uploadUrl", "protocol", "chunkSize"],
                      properties: {
                        uploadUrl: { type: "string" },
                        protocol: { type: "string", enum: ["tus"] },
                        chunkSize: { type: "integer" },
                      },
                    },
                  ],
                },
              },
            },
          },
          "204": {
            description: "Default Response",
            content: { "application/json": { schema: {} } },
          },
        },
      },
    },
    "/api/modules": {
      get: {
        responses: {
          "200": {
            description: "Default Response",
            content: {
              "application/json": {
                schema: {
                  type: "array",
                  items: {
                    type: "object",
                    required: ["id"],
                    properties: { id: { type: "string" } },
                  },
                },
              },
            },
          },
        },
      },
    },
  },
};

const render = (path: string, method: string, options = {}) =>
  operationMarkdown(document, { path, method }, { specUrl, ...options });

describe("operationMarkdown", () => {
  const page = render("/api/courses/{courseId}", "patch");

  it("starts with the method and path, then the operation's description", () => {
    expect(page.startsWith("`PATCH /api/courses/{courseId}`\n\nChanges the fields sent.\n")).toBe(
      true,
    );
  });

  it("lists each parameter with where it goes, its type, whether it is required and its description", () => {
    expect(page).toContain("| Name | In | Type | Required | Description |");
    expect(page).toContain(
      "| `courseId` | path | string, at least 1 character | yes | The course id. |",
    );
    expect(page).toContain("| `pageSize` | query | integer, 1 to 100, default `20` | no |  |");
  });

  it("a pipe in a parameter description does not break the table row", () => {
    expect(page).toContain(
      "string or array of string, one of `draft`, `published` | no | Keeps a \\| b. |",
    );
  });

  it("request fields carry required, limits and defaults", () => {
    expect(page).toContain("- `title` (string, required, 1 to 200 characters)");
    expect(page).toContain('- `description` (string, up to 5000 characters, default `""`)');
  });

  it("a format replaces its pattern, and a description is kept on one line", () => {
    expect(page).toContain("- `startsAt` (date-time string, nullable): Null clears it.");
  });

  it("the largest safe integer is not shown as a limit", () => {
    expect(page).toContain("- `seats` (integer, min 0)");
  });

  it("a recursive component schema is named and pointed to instead of expanded", () => {
    expect(page).toContain("- `extra` (`JsonValue`): Free JSON.");
    expect(page).toContain(
      "`JsonValue` is defined at `#/components/schemas/JsonValue` in the same document.",
    );
  });

  it("response fields are marked when optional and carry no input limits", () => {
    expect(page).toContain("### 200\n\nReturns `application/json`.\n\n- `id` (string)\n");
    expect(page).toContain("- `status` (string, one of `draft`, `published`): The state.");
    expect(page).toContain("- `thumbnailUrl` (string, nullable, optional)");
    expect(page).toContain("- `counts` (object, each key maps to integer)");
  });

  it("nested fields are indented, and past the depth limit listed by name with a pointer to the document", () => {
    expect(page).toContain(
      "- `settings` (object)\n  - `comments` (object)\n    - `policy` (object): Fields: `review`, `threads`.",
    );
    expect(page).not.toContain("`review` (boolean");
    expect(page).toContain(
      'Complete schemas: https://example.test/openapi.json, at `paths["/api/courses/{courseId}"].patch`. Nested objects listed by field name only are defined there in full.',
    );
  });

  it("a smaller depth limit cuts earlier", () => {
    expect(render("/api/courses/{courseId}", "patch", { maxDepth: 1 })).toContain(
      "- `settings` (object): Fields: `comments`.",
    );
  });

  it("error statuses with the same body share a line, and a described status gets its own", () => {
    expect(page).toContain("- `400`: JSON object with `error`, `issues`");
    expect(page).toContain("- `401`, `404`, `413`: JSON object with `error`, `message`");
    expect(page).toContain("- `413`: The body is larger than 1 MiB.");
  });

  it("without response fields only the names of the success body are listed", () => {
    const compact = render("/api/courses/{courseId}", "patch", { responseFields: false });
    expect(compact).toContain(
      "Object. Fields: `id`, `status`, `thumbnailUrl`, `counts`, `settings`.",
    );
    expect(compact).not.toContain("- `id` (string)");
    expect(compact).toContain("- `title` (string, required, 1 to 200 characters)");
  });

  it("variants list the fields they share once and their own fields per variant", () => {
    expect(render("/api/assets", "post")).toContain(
      [
        "### 201",
        "",
        "The ticket. Returns `application/json`.",
        "",
        "One of the following objects.",
        "",
        "- Every variant",
        "  - `uploadUrl` (string)",
        "- Variant 1: One PUT",
        "  - `protocol` (string, always `put`)",
        "- Variant 2",
        "  - `protocol` (string, always `tus`)",
        "  - `chunkSize` (integer)",
      ].join("\n"),
    );
  });

  it("a 204 has no body", () => {
    expect(render("/api/assets", "post")).toContain("### 204\n\nReturns no body.\n");
  });

  it("an array body says so before the fields of its items", () => {
    expect(render("/api/modules", "get")).toContain("Array of objects.\n\n- `id` (string)");
  });

  it("an operation the document does not have still points to the document", () => {
    expect(render("/api/none", "get")).toBe(
      "`GET /api/none`\n\nRequest and response schemas: https://example.test/openapi.json",
    );
  });
});
