const fs = require("node:fs");
const path = require("node:path");
const { NO_ROLE_LITERALS } = require("./tools/eslint/no-role-literals.cjs");

const CONTEXTS = [
  "identity",
  "organizations",
  "content",
  "entitlements",
  "progress",
  "assets",
  "integrations",
  "automations",
  "discussion",
];

const CROSS_CONTEXT_DEEP_IMPORTS = CONTEXTS.flatMap((c) => [`../${c}/*`, `!../${c}/index.js`]);

const REPORTING_CROSS_CONTEXT_DEEP_IMPORTS = CONTEXTS.flatMap((c) => [
  `../../${c}/*`,
  `!../../${c}/index.js`,
]);

const ADAPTER_RESTRICTED_IMPORTS = {
  paths: [
    {
      name: "@headless-lms/editor",
      message: "the editor contract is React-bound; server-side code never imports it",
    },
  ],
  patterns: [
    {
      group: ["@headless-lms/server", "@headless-lms/server/*"],
      message: "adapters implement core ports; they never import the server",
    },
  ],
};

const REPOSITORIES = "adapters/db/src/repositories";
const QUERIES = "adapters/db/src/queries";
const SHARED_SQL = "adapters/db/src/sql";
const REPOSITORY_TESTS = ["**/*.test.ts", "**/testing.ts"];

const SCHEMA_DIR = path.join(__dirname, "adapters/db/src/schema");
const SCHEMA_MODULES = fs
  .readdirSync(SCHEMA_DIR)
  .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts") && file !== "index.ts")
  .map((file) => file.replace(/\.ts$/, ""));
const TABLE_MODULES = Object.fromEntries(
  SCHEMA_MODULES.flatMap((module) =>
    [
      ...fs
        .readFileSync(path.join(SCHEMA_DIR, `${module}.ts`), "utf8")
        .matchAll(/\bpg(?:Table|View)\(\s*["']([a-z0-9_]+)["']/g),
    ].map((match) => [match[1], module]),
  ),
);

const QUERY_FORBIDDEN_SCHEMA = ["better-auth", "credentials"];
const QUERY_SCHEMA = SCHEMA_MODULES.filter((module) => !QUERY_FORBIDDEN_SCHEMA.includes(module));

const REPOSITORY_SQL_REASON =
  "A repository reads and writes only its own context's tables; a read that joins another context's tables is a query (docs/api-design.md, rules 1 and 3).";
const QUERY_SECRETS_REASON =
  "A query never reads the auth provider's tables or stored credentials (docs/api-design.md, rule 4).";

const CALLER_LOOKUP = `${REPOSITORIES}/organizations/caller.ts`;
const CALLER_LOOKUP_REASON =
  "The caller lookup is the one repository read that joins users, only to find the person an account belongs to; every other table it reads is organizations' own.";
const { users: _users, ...TABLES_BESIDE_USERS } = TABLE_MODULES;

const ROUTES = "packages/server/src/http/routes";
const MCP_TOOLS = "packages/server/src/http/mcp/tools";
const AUTH_PROVIDER =
  "the data lives in the auth provider or the credential store, which no query reads (docs/api-design.md, rule 4)";
const READ_EXCEPTIONS = [
  {
    method: "GET",
    url: "/api/automations/actions",
    reason: "a code catalog: the actions the installation registers",
  },
  {
    method: "GET",
    url: "/api/automations/triggers",
    reason: "a code catalog: the triggers the installation registers",
  },
  {
    tool: "list_automation_actions",
    reason: "a code catalog: the actions the installation registers",
  },
  {
    tool: "list_automation_triggers",
    reason: "a code catalog: the triggers the installation registers",
  },
  {
    method: "GET",
    url: "/api/integrations/available",
    reason: "configuration: the integrations the installation loaded from its plugins folder",
  },
  {
    method: "GET",
    url: "/api/installation",
    reason: "configuration: whether sign-up is disabled, read before sign-in",
  },
  {
    method: "GET",
    url: "/api/member/push-config",
    reason: "configuration: the push providers the installation is set up with",
  },
  {
    method: "GET",
    url: "/api/access/permissions/list",
    reason: "a code catalog: every permission with its label, description and level",
  },
  {
    method: "GET",
    url: "/api/access/permissions",
    reason:
      "the caller's permissions as resolved for the request; nothing is read from the database",
  },
  {
    method: "GET",
    url: "/api/notification-types",
    reason: "a code catalog: the notification types the installation declares",
  },
  {
    method: "GET",
    url: "/api/notification-channels",
    reason: "configuration: the notification channels the installation delivers on",
  },
  { method: "GET", url: "/api/access/connected-apps", reason: AUTH_PROVIDER },
  { method: "GET", url: "/api/access/api-keys", reason: AUTH_PROVIDER },
  {
    method: "GET",
    url: "/api/automations/webhooks/:webhookId/secret",
    reason: `reveals a webhook secret: ${AUTH_PROVIDER}`,
  },
  {
    method: "GET",
    url: "/api/communities/:communityId/chats/events",
    reason: "the live chat stream (server-sent events), not a read of one resource",
  },
  {
    method: "GET",
    url: "/api/app",
    reason:
      "the app lookup before sign-in: answers for the request's domain, with no caller and no organization to scope a query to",
  },
  {
    method: "GET",
    url: "/api/organizations/invites/:token",
    reason:
      "the invite lookup before sign-in: resolves a token with no caller and no organization to scope a query to",
  },
  {
    method: "GET",
    url: "/api/platform/organizations",
    reason:
      "platform key only: finds an organization by slug across organizations, with no organization caller to scope a query to",
  },
];
const WRITE_EXCEPTIONS = [
  {
    method: "POST",
    url: "/api/access/api-keys",
    reason: `returns the new key once, which cannot be read back: ${AUTH_PROVIDER}`,
  },
  {
    method: "POST",
    url: "/api/automations/webhooks/:webhookId/secret/rotate",
    reason: `returns the new secret once: ${AUTH_PROVIDER}`,
  },
  {
    method: "POST",
    url: "/api/platform/organizations",
    reason:
      "platform key only: returns the new organization and its first API key once, with no organization caller to scope a query to",
  },
  {
    method: "PATCH",
    url: "/api/platform/organizations/:orgId",
    reason:
      "platform key only: returns the organization it changed, with no organization caller to scope a query to",
  },
  {
    method: "POST",
    url: "/api/platform/organizations/:orgId/api-keys",
    reason: `platform key only: returns the new key once: ${AUTH_PROVIDER}`,
  },
  {
    method: "POST",
    url: "/api/organizations",
    reason:
      "the caller is not yet a member of the organization the command creates, so there is no caller in it to scope a query to",
  },
  {
    method: "POST",
    url: "/api/organizations/invites/accept",
    reason: "returns an empty object; there is no resource to read back",
  },
  {
    method: "POST",
    url: "/api/integrations/:integrationId/actions/:actionId",
    reason: "returns what the integration's action answered, not a stored resource",
  },
  {
    method: "POST",
    url: "/api/member/progress",
    reason:
      "returns whether the report completed the activity, an outcome of the command, not a resource",
  },
  {
    method: "POST",
    url: "/api/video-hosts/:hostId/notifications",
    reason:
      "a provider's notification has no organization caller; it only names a video to refresh",
  },
];

const sqlTablesRule = (allow, reason) => ["error", { tables: TABLE_MODULES, allow, reason }];

const REPOSITORY_FOLDERS = ["identity", "organizations", "discussion", "automations"];

const repositorySchemaRule = (schemaModules, message, folder) => [
  "error",
  {
    paths: ADAPTER_RESTRICTED_IMPORTS.paths,
    patterns: [
      ...ADAPTER_RESTRICTED_IMPORTS.patterns,
      {
        group: ["**/schema/*", ...schemaModules.map((m) => `!**/schema/${m}.js`)],
        message,
      },
      {
        group: REPOSITORY_FOLDERS.filter((f) => f !== folder).flatMap((f) => [
          `./${f}/*`,
          `../${f}/*`,
        ]),
        message: "a context's repository modules are imported only by that context's repository",
      },
      {
        group: ["**/queries/*", "**/queries/**"],
        message: "a repository serves commands and never uses a query (docs/api-design.md, rule 4)",
      },
    ],
  },
];

const REPOSITORY_SCHEMA = [
  {
    files: ["identity.ts", "identity/*.ts"],
    schema: ["identity"],
    owner: "identity",
  },
  {
    files: ["organizations.ts", "organizations/*.ts"],
    schema: ["organizations", "roles", "settings"],
    owner: "organizations",
  },
  { files: ["content.ts"], schema: ["content", "settings"], owner: "content" },
  { files: ["entitlements.ts"], schema: ["entitlements"], owner: "entitlements" },
  { files: ["discussion.ts", "discussion/*.ts"], schema: ["discussion"], owner: "discussion" },
  { files: ["automations.ts", "automations/*.ts"], schema: ["automations"], owner: "automations" },
  { files: ["assets.ts"], schema: ["assets"], owner: "assets" },
  { files: ["progress.ts"], schema: ["progress"], owner: "progress" },
  { files: ["integrations.ts"], schema: ["integrations"], owner: "integrations" },
  { files: ["credentials.ts"], schema: ["credentials"], owner: "the credentials store" },
  { files: ["outbox.ts"], schema: ["outbox"], owner: "the outbox" },
];

const REPOSITORY_HELPERS = ["deep-merge.ts", "inserted-row.ts"];

function repositoryFiles(dir = "") {
  return fs
    .readdirSync(path.join(__dirname, REPOSITORIES, dir), { withFileTypes: true })
    .flatMap((entry) => {
      const file = dir ? `${dir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        return repositoryFiles(file);
      }
      return file.endsWith(".ts") && !file.endsWith(".test.ts") && entry.name !== "testing.ts"
        ? [file]
        : [];
    });
}

function matchesPattern(pattern, file) {
  return pattern.endsWith("/*.ts")
    ? path.dirname(file) === pattern.slice(0, -"/*.ts".length)
    : pattern === file;
}

(function assertOneOwnerPerRepositoryFile() {
  const files = repositoryFiles();
  const patterns = [
    ...REPOSITORY_SCHEMA.flatMap(({ files: owned }) => owned),
    ...REPOSITORY_HELPERS,
  ];
  for (const pattern of patterns) {
    if (!files.some((file) => matchesPattern(pattern, file))) {
      throw new Error(`.eslintrc.cjs names ${REPOSITORIES}/${pattern}, which no longer exists`);
    }
  }
  for (const file of files) {
    const owners = patterns.filter((pattern) => matchesPattern(pattern, file));
    if (owners.length !== 1) {
      throw new Error(
        `${REPOSITORIES}/${file} must map to exactly one owner in .eslintrc.cjs; it maps to ${owners.length}`,
      );
    }
  }
})();

const COERCE_NUMBER = {
  selector:
    "CallExpression[callee.object.object.name='z'][callee.object.property.name='coerce'][callee.property.name='number']",
  message:
    "Use queryNumber() from packages/server/src/http/schemas/shared.ts. z.coerce.number() turns the boolean true into 1, so ?page=true is accepted as page 1.",
};

module.exports = {
  root: true,
  parser: "@typescript-eslint/parser",
  parserOptions: { ecmaVersion: 2022, sourceType: "module" },
  plugins: ["@typescript-eslint", "api-design"],
  extends: ["eslint:recommended", "plugin:@typescript-eslint/recommended"],
  rules: {
    curly: ["error", "all"],
    "no-unused-vars": "off",
    "@typescript-eslint/no-unused-vars": [
      "error",
      { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" },
    ],
    "@typescript-eslint/no-empty-object-type": "off",
    "no-restricted-syntax": NO_ROLE_LITERALS,
  },
  overrides: [
    {
      files: ["packages/**/*.ts", "adapters/**/*.ts", "plugins/**/*.ts"],
      excludedFiles: ["packages/core/src/shared/person-name.ts"],
      rules: { "api-design/display-name": "error" },
    },
    {
      files: ["packages/core/src/**/*.ts"],
      excludedFiles: ["**/*.test.ts"],
      rules: {
        "api-design/write-in-unit-of-work": [
          "error",
          { allow: ["patchSettings", "bookmarkPost", "unbookmarkPost", "claimDelivery"] },
        ],
      },
    },
    {
      files: ["packages/core/src/**/*.ts"],
      excludedFiles: ["**/*.test.ts"],
      rules: { "api-design/no-pool-read-in-transaction": "error" },
    },
    {
      files: [
        "packages/server/**/*.ts",
        "packages/core/**/*.ts",
        "adapters/*/src/**/*.ts",
        "apps/api/src/**/*.ts",
      ],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            paths: [
              {
                name: "@headless-lms/editor",
                message: "the editor contract is React-bound; server-side code never imports it",
              },
            ],
          },
        ],
        "api-design/describe-logged-error": "error",
      },
    },
    {
      files: [
        ...CONTEXTS.map((c) => `packages/core/src/${c}/**/*.ts`),
        "packages/core/src/shared/**/*.ts",
        "packages/core/src/types/**/*.ts",
      ],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            paths: [
              { name: "fastify", message: "core must be framework-free" },
              { name: "pg", message: "core must be runtime-free" },
              {
                name: "drizzle-orm",
                message:
                  "core must be persistence-free; schema + repos live in @headless-lms/adapter-db",
              },
              { name: "@headless-lms/editor", message: "editor contract is React-bound" },
            ],
            patterns: [
              {
                group: ["drizzle-orm/*"],
                message: "core must be persistence-free",
              },
              {
                group: ["@headless-lms/adapter-*", "@headless-lms/server"],
                message: "core may not import adapters or the server",
              },
              {
                group: ["**/reporting/**", "@headless-lms/core/reporting/*"],
                message: "core contexts may not import reporting",
              },
              {
                group: CROSS_CONTEXT_DEEP_IMPORTS,
                message: "import another context only via its public index.ts",
              },
            ],
          },
        ],
      },
    },
    {
      files: ["packages/core/src/reporting/**/*.ts"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            paths: [
              {
                name: "@headless-lms/editor",
                message: "the editor contract is React-bound; server-side code never imports it",
              },
            ],
            patterns: [
              {
                group: [
                  "@headless-lms/adapter-*",
                  "@headless-lms/server",
                  "drizzle-orm",
                  "drizzle-orm/*",
                ],
                message: "reporting composes core surfaces only",
              },
              {
                group: REPORTING_CROSS_CONTEXT_DEEP_IMPORTS,
                message: "reporting imports a context only via its public index.ts",
              },
            ],
          },
        ],
      },
    },
    {
      files: ["adapters/*/src/**/*.ts"],
      rules: {
        "no-restricted-imports": ["error", ADAPTER_RESTRICTED_IMPORTS],
      },
    },
    {
      files: ["adapters/video-*/src/client/**/*.ts"],
      excludedFiles: ["**/*.test.ts"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            paths: ADAPTER_RESTRICTED_IMPORTS.paths,
            patterns: [
              {
                group: ["@headless-lms/*", "!@headless-lms/video-upload", "@aws-sdk/*", "node:*"],
                message: "the client entry runs in a browser; it imports no server code",
              },
              {
                group: ["**/server/**"],
                message: "the client entry never imports the server entry",
              },
            ],
          },
        ],
      },
    },
    {
      files: ["adapters/video-*/src/server/**/*.ts"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            paths: ADAPTER_RESTRICTED_IMPORTS.paths,
            patterns: [
              ...ADAPTER_RESTRICTED_IMPORTS.patterns,
              {
                group: ["**/client/**"],
                message: "the server entry never imports the client entry",
              },
            ],
          },
        ],
      },
    },
    {
      files: ["adapters/workflow-cloudflare/src/worker/**/*.ts"],
      excludedFiles: ["**/*.test.ts"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            paths: ADAPTER_RESTRICTED_IMPORTS.paths,
            patterns: [
              {
                group: [
                  "@headless-lms/*",
                  "!@headless-lms/core",
                  "@headless-lms/core/*",
                  "!@headless-lms/core/types",
                  "node:*",
                ],
                message: "the worker entry runs on Cloudflare; it imports only types from the core",
              },
              {
                group: ["**/server/**"],
                message: "the worker entry never imports the server entry",
              },
            ],
          },
        ],
      },
    },
    {
      files: [`${REPOSITORIES}/**/*.ts`],
      excludedFiles: REPOSITORY_TESTS,
      rules: {
        "no-restricted-imports": repositorySchemaRule(
          [],
          "a repository reads only its own context's tables; import its context's schema module, never the schema index",
        ),
        "api-design/sql-tables": sqlTablesRule([], REPOSITORY_SQL_REASON),
        "api-design/translate-db-errors": "error",
      },
    },
    ...REPOSITORY_SCHEMA.map(({ files, schema, owner, message }) => ({
      files: files.map((f) => `${REPOSITORIES}/${f}`),
      excludedFiles: REPOSITORY_TESTS,
      rules: {
        "no-restricted-imports": repositorySchemaRule(
          schema,
          message ??
            `a repository reads only its own context's tables: ${owner} imports only schema/${schema.join(", schema/")}`,
          owner,
        ),
        "api-design/sql-tables": sqlTablesRule(schema, REPOSITORY_SQL_REASON),
      },
    })),
    {
      files: [CALLER_LOOKUP],
      rules: {
        "api-design/sql-tables": [
          "error",
          {
            tables: TABLES_BESIDE_USERS,
            allow: ["organizations", "roles"],
            reason: CALLER_LOOKUP_REASON,
          },
        ],
        "api-design/no-writes": "error",
      },
    },
    {
      files: [`${QUERIES}/**/*.ts`],
      excludedFiles: REPOSITORY_TESTS,
      rules: {
        "no-restricted-imports": [
          "error",
          {
            paths: ADAPTER_RESTRICTED_IMPORTS.paths,
            patterns: [
              ...ADAPTER_RESTRICTED_IMPORTS.patterns,
              {
                group: ["**/schema/index.js"],
                message: "import the schema modules a query reads, never the schema index",
              },
              {
                group: QUERY_FORBIDDEN_SCHEMA.map((module) => `**/schema/${module}.js`),
                message: QUERY_SECRETS_REASON,
              },
              {
                group: ["**/repositories/*", "**/repositories/**"],
                message:
                  "a query never imports a repository module; a SQL helper both sides share lives in adapters/db/src/sql (docs/api-design.md, rule 4)",
              },
            ],
          },
        ],
        "api-design/sql-tables": sqlTablesRule(QUERY_SCHEMA, QUERY_SECRETS_REASON),
        "api-design/no-writes": "error",
        "api-design/translate-db-errors": "error",
      },
    },
    {
      files: [`${SHARED_SQL}/**/*.ts`],
      excludedFiles: REPOSITORY_TESTS,
      rules: {
        "no-restricted-imports": [
          "error",
          {
            paths: ADAPTER_RESTRICTED_IMPORTS.paths,
            patterns: [
              ...ADAPTER_RESTRICTED_IMPORTS.patterns,
              {
                group: [
                  "**/schema/*",
                  "**/repositories/*",
                  "**/repositories/**",
                  "**/queries/*",
                  "**/queries/**",
                ],
                message:
                  "a shared SQL helper takes the columns it works on as arguments; it imports neither a schema module nor either side that uses it",
              },
            ],
          },
        ],
        "api-design/no-writes": "error",
      },
    },
    {
      files: ["packages/core/src/**/*.ts"],
      excludedFiles: ["**/*.test.ts", "**/testing.ts"],
      rules: {
        "api-design/no-paged-repository": "error",
      },
    },
    {
      files: ["packages/server/src/http/**/*.ts"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            paths: [
              {
                name: "@headless-lms/editor",
                message: "the editor contract is React-bound; server-side code never imports it",
              },
            ],
            patterns: [
              {
                group: ["@headless-lms/adapter-*", "@headless-lms/adapter-*/**"],
                message:
                  "routes and MCP tools call a context's commands and queries through the container, never an adapter",
              },
            ],
          },
        ],
      },
    },
    {
      files: [`${ROUTES}/**/*.ts`, `${MCP_TOOLS}/**/*.ts`],
      excludedFiles: ["**/*.test.ts"],
      rules: {
        "api-design/get-calls-one-query": ["error", { exceptions: READ_EXCEPTIONS }],
        "api-design/command-not-query": ["error", { exceptions: WRITE_EXCEPTIONS }],
      },
    },
    {
      files: ["packages/server/src/http/schemas/**/*.ts"],
      rules: {
        "no-restricted-syntax": ["error", ...NO_ROLE_LITERALS.slice(1), COERCE_NUMBER],
        "api-design/strict-request-body": "error",
      },
    },
    {
      files: ["adapters/auth/src/access.ts", "adapters/auth/src/better-auth.ts"],
      rules: { "no-restricted-syntax": "off" },
    },
  ],
};
