import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "**/dist/**",
      "**/node_modules/**",
      "**/coverage/**",
      ".autocode/**",
      // Runtime files a VS Code extension writes into the working tree.
      // Git-ignored, but ESLint does not read .gitignore.
      ".github/modernize/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // Plain-JS dev tooling under tools/. TypeScript resolves globals from its
    // own lib declarations, so no-undef is off for .ts; these files need them
    // named explicitly.
    files: ["tools/**/*.js", "tools/**/*.mjs"],
    languageOptions: {
      globals: {
        URL: "readonly",
        clearTimeout: "readonly",
        console: "readonly",
        fetch: "readonly",
        process: "readonly",
        setTimeout: "readonly",
      },
    },
  },
  {
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_" },
      ],
    },
  },
);
