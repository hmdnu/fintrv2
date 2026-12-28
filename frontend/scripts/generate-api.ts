// Generate src/lib/api-types.ts from the running backend's OpenAPI document.
//
// openapi-typescript 7.x peers on TypeScript 5.x and uses the compiler API at import time,
// while the app itself stays on TypeScript 7.1.2. The `typescript-5` dependency alias
// (see package.json) provides the generator's own compiler; linking it into
// node_modules/openapi-typescript/node_modules makes the generator's bare
// `import ts from "typescript"` resolve to it instead of the app's TypeScript 7.
import { spawnSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  symlinkSync,
  unlinkSync,
} from "node:fs";
import type { Stats } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
const apiBaseUrl = (process.env.API_BASE_URL || "http://localhost:8787").replace(/\/+$/, "");
const generatorDir = join(root, "node_modules", "openapi-typescript");
const typescript5 = join(root, "node_modules", "typescript-5");
const linkDir = join(generatorDir, "node_modules");
const link = join(linkDir, "typescript");

if (!existsSync(typescript5)) {
  console.error(
    "Missing node_modules/typescript-5. Run `bun install` before `bun run generate:api`.",
  );
  process.exit(1);
}

mkdirSync(linkDir, { recursive: true });

const relativeTypescript5 = relative(linkDir, typescript5);
let linkStats: Stats | undefined;
try {
  linkStats = lstatSync(link);
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
}

if (linkStats?.isSymbolicLink()) {
  if (readlinkSync(link) !== relativeTypescript5) {
    unlinkSync(link);
    symlinkSync(relativeTypescript5, link, "dir");
  }
} else if (linkStats) {
  const installed = JSON.parse(
    readFileSync(join(link, "package.json"), "utf8"),
  ) as { version?: string };
  if (installed.version !== "5.9.3") {
    throw new Error(`Unexpected TypeScript installation at ${link}`);
  }
} else {
  symlinkSync(relativeTypescript5, link, "dir");
}

const result = spawnSync(
  process.execPath,
  [
    join(generatorDir, "bin", "cli.js"),
    `${apiBaseUrl}/docs/openapi.json`,
    "--output",
    join(root, "src", "lib", "api-types.ts"),
  ],
  { cwd: root, stdio: "inherit" },
);

if (result.error) throw result.error;
process.exit(result.status ?? 1);
