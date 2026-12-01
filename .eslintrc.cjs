const fs = require("node:fs");
const path = require("node:path");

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

const ROLE_NAME = "/^(role|roleKey|roleName)$/";
const ROLE_LITERAL_MESSAGE =
  "decide with a permission check, never by comparing a role's name or key";
const NO_ROLE_LITERALS = [
  "error",
  ...["left", "right"].flatMap((side) => {
    const other = side === "left" ? "right" : "left";
    return [
      {
        selector: `BinaryExpression[operator=/^[!=]==?$/][${side}.type='Identifier'][${side}.name=${ROLE_NAME}][${other}.type='Literal'][${other}.raw=/^['\"]/]`,
        message: ROLE_LITERAL_MESSAGE,
      },
      {
        selector: `BinaryExpression[operator=/^[!=]==?$/][${side}.type='MemberExpression'][${side}.property.name=${ROLE_NAME}][${other}.type='Literal'][${other}.raw=/^['\"]/]`,
        message: ROLE_LITERAL_MESSAGE,
      },
    ];
  }),
  {
    selector: `SwitchStatement[discriminant.property.name=${ROLE_NAME}]`,
    message: ROLE_LITERAL_MESSAGE,
  },
  {
    selector: `SwitchStatement[discriminant.name=${ROLE_NAME}]`,
    message: ROLE_LITERAL_MESSAGE,
  },
];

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

const KNOWN_VIOLATIONS = {
  pagedRepositoryMethods: [
    {
      issue: 54,
      methods: [
        "AssetsRepository.list",
        "AutomationsRepository.listRuns",
        "AutomationsRepository.listNotifications",
        "ContentRepository.listCourses",
        "ContentRepository.listContent",
        "ContentRepository.listDownloads",
        "ContentRepository.listEvents",
        "ContentRepository.listBundles",
        "ContentRepository.listCommunities",
        "DiscussionRepository.listCommentThreadsByPost",
        "DiscussionRepository.listComments",
        "DiscussionRepository.listPublishedPosts",
        "DiscussionRepository.listPostsByAuthor",
        "DiscussionRepository.listBookmarkedPosts",
        "DiscussionRepository.listChatsForUser",
        "DiscussionRepository.listMessages",
        "EntitlementsRepository.list",
        "EntitlementsRepository.listSpaceMembers",
      ],
    },
    {
      issue: 55,
      methods: [
        "AdminReportRepository.courseLearners",
        "AdminReportRepository.listStudents",
        "AdminReportRepository.communityMembers",
        "AdminReportRepository.spaceRoster",
        "AdminReportRepository.eventAttendees",
        "MemberReportRepository.directory",
        "MemberReportRepository.eventAttendees",
        "MemberReportRepository.events",
      ],
    },
  ],
  foreignSqlInRepositories: [{ issue: 54, files: ["content-title.ts"], schema: ["content"] }],
};

const KNOWN_PAGED_REPOSITORY_METHODS = KNOWN_VIOLATIONS.pagedRepositoryMethods.flatMap(
  ({ methods }) => methods,
);
const KNOWN_FOREIGN_SQL = KNOWN_VIOLATIONS.foreignSqlInRepositories;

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
    schema: ["identity", "better-auth"],
    owner: "identity",
  },
  {
    files: ["organizations.ts", "organizations/*.ts"],
    schema: ["organizations", "roles", "settings"],
    owner: "organizations",
  },
  { files: ["content.ts"], schema: ["content", "settings"], owner: "content" },
  {
    files: ["entitlements.ts", "grant-covers.ts"],
    schema: ["entitlements"],
    owner: "entitlements",
  },
  { files: ["discussion.ts", "discussion/*.ts"], schema: ["discussion"], owner: "discussion" },
  { files: ["automations.ts", "automations/*.ts"], schema: ["automations"], owner: "automations" },
  { files: ["assets.ts"], schema: ["assets"], owner: "assets" },
  { files: ["progress.ts"], schema: ["progress"], owner: "progress" },
  { files: ["integrations.ts"], schema: ["integrations"], owner: "integrations" },
  { files: ["credentials.ts"], schema: ["credentials"], owner: "the credentials store" },
  { files: ["outbox.ts"], schema: ["outbox"], owner: "the outbox" },
  {
    files: ["admin.ts", "member.ts", "event-reports.ts", "reporting-access.ts"],
    schema: [
      "organizations",
      "roles",
      "settings",
      "content",
      "entitlements",
      "discussion",
      "automations",
      "assets",
      "progress",
      "integrations",
      "credentials",
      "outbox",
      "reporting",
    ],
    message:
      "reporting reads every context's tables except identity's and better-auth's; people come through organizations",
  },
];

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
      files: ["packages/server/**/*.ts", "packages/core/**/*.ts", "adapters/*/src/**/*.ts"],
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
      files: [`${REPOSITORIES}/**/*.ts`],
      excludedFiles: REPOSITORY_TESTS,
      rules: {
        "no-restricted-imports": repositorySchemaRule(
          [],
          "a repository reads only its own context's tables; import its context's schema module, never the schema index",
        ),
        "api-design/sql-tables": sqlTablesRule([], REPOSITORY_SQL_REASON),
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
    ...KNOWN_FOREIGN_SQL.map(({ files, schema }) => ({
      files: files.map((f) => `${REPOSITORIES}/${f}`),
      rules: { "api-design/sql-tables": sqlTablesRule(schema, REPOSITORY_SQL_REASON) },
    })),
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
            ],
          },
        ],
        "api-design/sql-tables": sqlTablesRule(QUERY_SCHEMA, QUERY_SECRETS_REASON),
        "api-design/no-writes": "error",
      },
    },
    {
      files: ["packages/core/src/**/*.ts"],
      excludedFiles: ["**/*.test.ts", "**/testing.ts"],
      rules: {
        "api-design/no-paged-repository": ["error", { known: KNOWN_PAGED_REPOSITORY_METHODS }],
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
      files: ["adapters/auth/src/access.ts", "adapters/auth/src/better-auth.ts"],
      rules: { "no-restricted-syntax": "off" },
    },
  ],
};
