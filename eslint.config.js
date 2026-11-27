import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    ignores: [
      "node_modules/**",
      ".next/**",
      "dist/**",
      "out/**",
      "build/**",
      ".turbo/**",
      ".opencode/**",
      ".kilo/**",
      ".agents/**",
      ".ai-loop/**",
      ".crush/**",
      ".freebuff/**",
      ".neon/**",
      ".playwright-mcp/**",
      ".qa/**",
      "storage/**",
      "backups/**",
      "_not_needed/**",
      "*.config.ts",
      "*.config.js",
      "next-env.d.ts",
      "tsbuildinfo/**",
      "pnpm-lock.yaml",
      "package-lock.json",
      "yarn.lock",
    ],
  },
  {
    files: ["**/*.ts", "**/*.tsx"],
    rules: {
      // An underscore prefix is the codebase's established convention for a
      // parameter or variable that must stay in the signature but is not read
      // (interface compatibility, destructuring rest, deliberate stubs).
      // Without this, every such name is reported as unused.
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
          destructuredArrayIgnorePattern: "^_",
        },
      ],
    },
  },
);
