import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";

// Same rules as the old .eslintrc.json ("extends": "next/core-web-vitals"), in ESLint 9's flat config
// format. `next lint` was removed in Next 16, so the lint script runs eslint directly.
const eslintConfig = defineConfig([
  ...nextVitals,
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts", ".netlify/**"]),
]);

export default eslintConfig;
