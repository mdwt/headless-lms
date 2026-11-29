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
const REPOSITORY_TESTS = ["**/*.test.ts", "**/testing.ts"];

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
        message: "a context's query modules are imported only by that context's repository",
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
    files: ["entitlements.ts", "grant-covers.ts", "entitlement-lists.ts"],
    schema: ["entitlements"],
    owner: "entitlements",
  },
  {
    files: ["person.ts"],
    schema: ["identity", "better-auth", "organizations"],
    message:
      "person.ts is the one module that reads identity's tables for lists: it joins users, user_profiles and the auth user to org users and their invites, read only",
  },
  { files: ["discussion.ts", "discussion/*.ts"], schema: ["discussion"], owner: "discussion" },
  { files: ["automations.ts", "automations/*.ts"], schema: ["automations"], owner: "automations" },
  { files: ["assets.ts"], schema: ["assets"], owner: "assets" },
  { files: ["progress.ts"], schema: ["progress"], owner: "progress" },
  { files: ["integrations.ts"], schema: ["integrations"], owner: "integrations" },
  { files: ["credentials.ts"], schema: ["credentials"], owner: "the credentials store" },
  { files: ["outbox.ts"], schema: ["outbox"], owner: "the outbox" },
  {
    files: [
      "admin.ts",
      "member.ts",
      "event-reports.ts",
      "reporting-access.ts",
      "linked-files.ts",
      "course-learners.ts",
      "entitlement-overview.ts",
    ],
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
      "reporting reads every context's tables except identity's and better-auth's, which it reads only through person.ts",
  },
];

module.exports = {
  root: true,
  parser: "@typescript-eslint/parser",
  parserOptions: { ecmaVersion: 2022, sourceType: "module" },
  plugins: ["@typescript-eslint"],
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
      },
    })),
    {
      files: ["adapters/auth/src/access.ts", "adapters/auth/src/better-auth.ts"],
      rules: { "no-restricted-syntax": "off" },
    },
  ],
};
