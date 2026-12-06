import { createRequire } from "node:module";
import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import apiDesign from "../../tools/eslint-plugin-api-design/src/index.cjs";

const require = createRequire(import.meta.url);
const { NO_ROLE_LITERALS } = require("../../tools/eslint/no-role-literals.cjs");

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts"]),
  {
    plugins: { "api-design": apiDesign },
    rules: {
      "api-design/rethrow-redirect": "error",
      // Honor the conventional `_`-prefix opt-out for intentionally-unused
      // bindings (e.g. role-agnostic guard signatures). The rule stays active
      // for every genuinely-unused identifier.
      "no-restricted-syntax": NO_ROLE_LITERALS,
      "api-design/exhaustive-deps-disable": "error",
      "api-design/display-name": "error",
      "@typescript-eslint/no-unused-vars": [
        "warn",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
        },
      ],
    },
  },
]);

export default eslintConfig;
