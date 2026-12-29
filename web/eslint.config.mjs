import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { FlatCompat } from "@eslint/eslintrc";

// eslint-config-next 15 仍是舊格式，用 FlatCompat 轉給 ESLint 9 使用
const compat = new FlatCompat({ baseDirectory: dirname(fileURLToPath(import.meta.url)) });

const config = [
  { ignores: [".next/**", "node_modules/**", "next-env.d.ts"] },
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  {
    rules: {
      // 乾淨度規則：除錯殘留、寬鬆比較、可以用 const 卻用 let
      "no-console": ["error", { allow: ["warn", "error"] }],
      "no-debugger": "error",
      eqeqeq: ["error", "always", { null: "ignore" }],
      "prefer-const": "error",
      "no-var": "error",
      // 以底線開頭代表刻意不使用
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
    },
  },
  {
    // ImageResponse 只吃一般 img。寫在這裡是因為行內 disable 註解在 Linux 與 Windows 的判定不同
    files: ["src/app/icon.tsx", "src/app/apple-icon.tsx"],
    rules: { "@next/next/no-img-element": "off" },
  },
  {
    // 資料庫腳本是命令列工具，本來就靠 console.log 回報進度
    files: ["scripts/**"],
    rules: { "no-console": "off" },
  },
];

export default config;
