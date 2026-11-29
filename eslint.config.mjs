import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "node_modules/**",
      "dist/**",
      "coverage/**",
      ".artifacts/**",
      ".reference/**",
      "public/**",
      "reports/**",
      "score-import-output/**",
      "test-results/**",
      "playwright-report/**",
      "app.js",
      "src/vendor/**",
    ],
  },
  {
    files: ["**/*.mjs"],
    ...js.configs.recommended,
    languageOptions: {
      ...js.configs.recommended.languageOptions,
      globals: {
        console: "readonly",
        process: "readonly",
        URL: "readonly",
        structuredClone: "readonly",
      },
    },
  },
  {
    files: ["**/*.ts", "**/*.tsx"],
    extends: [js.configs.recommended, ...tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    linterOptions: { reportUnusedDisableDirectives: "error" },
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/consistent-type-imports": "error",
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", ignoreRestSiblings: true },
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "CallExpression[callee.type='MemberExpression'][callee.object.name=/^(test|it|describe)$/][callee.property.name='only']",
          message: "Do not commit focused tests.",
        },
      ],
    },
  },
  {
    files: ["src/music/**/*.ts", "src/harmonica/**/*.ts", "src/score-editor/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "node:*",
                "bun",
                "bun:*",
                "fs",
                "fs/*",
                "path",
                "os",
                "http",
                "https",
                "net",
                "child_process",
                "worker_threads",
                "react",
                "react-dom",
              ],
              message:
                "Framework or Node/Bun environment facilities do not belong in the pure music/editor domain.",
            },
          ],
        },
      ],
    },
  },
);
