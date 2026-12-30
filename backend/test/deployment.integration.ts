import { readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { mock } from "bun:test";
import { getPlatformProxy } from "wrangler";
import type { AppEnv } from "../src/types/app-env.types";

const DIST_DIR = resolve(import.meta.dir, "../../frontend/dist");
const INDEX_HTML = readFileSync(join(DIST_DIR, "index.html"), "utf8");
const PACKAGE_MANIFEST: unknown = JSON.parse(
  readFileSync(resolve(import.meta.dir, "../package.json"), "utf8"),
);
if (
  PACKAGE_MANIFEST === null ||
  typeof PACKAGE_MANIFEST !== "object" ||
  !("version" in PACKAGE_MANIFEST)
) {
  throw new Error("backend/package.json must contain a version");
}
const PACKAGE_VERSION: unknown = PACKAGE_MANIFEST.version;
if (typeof PACKAGE_VERSION !== "string") {
  throw new Error("backend/package.json version must be a string");
}
const EXPECTED_APP_VERSION = PACKAGE_VERSION;

const CONTENT_TYPES: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".map": "application/json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

type Envelope = {
  code?: number;
  message?: string;
  data?: unknown;
};

type OpenApiOperation = {
  responses?: Record<
    string,
    { content?: Record<string, unknown>; description?: string }
  >;
};

type OpenApiDocument = {
  openapi?: string;
  info?: { version?: string };
  paths?: Record<string, Record<string, OpenApiOperation>>;
};

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(`Assertion: ${message}`);
  }
}

function expectEqual(
  actual: unknown,
  expected: unknown,
  message: string,
): void {
  if (actual !== expected) {
    throw new Error(
      `Assertion: ${message} (expected ${String(expected)}, got ${String(actual)})`,
    );
  }
}

async function applyMigration(db: D1Database, path: string): Promise<void> {
  const sql = readFileSync(path, "utf8");
  for (const part of sql.split("--> statement-breakpoint")) {
    const statement = part.trim();
    if (statement) {
      await db.prepare(statement).run();
    }
  }
}

function createAssetsFetcher(): Fetcher {
  const fetch = async (input: RequestInfo | URL): Promise<Response> => {
    const request =
      input instanceof Request ? input : new Request(String(input));
    const url = new URL(request.url);
    const pathname = decodeURIComponent(url.pathname);
    const relative = pathname === "/" ? "index.html" : pathname.slice(1);
    const filePath = resolve(DIST_DIR, relative);

    if (
      filePath !== DIST_DIR &&
      !filePath.startsWith(`${DIST_DIR}/`)
    ) {
      return new Response("Not Found", { status: 404 });
    }

    let isFile = false;
    try {
      isFile = statSync(filePath).isFile();
    } catch {
      isFile = false;
    }
    if (!isFile) {
      return new Response("Not Found", { status: 404 });
    }

    const headers = {
      "content-type":
        CONTENT_TYPES[extname(filePath).toLowerCase()] ??
        "application/octet-stream",
    };
    if (request.method === "HEAD") {
      return new Response(null, { status: 200, headers });
    }
    return new Response(readFileSync(filePath), { status: 200, headers });
  };

  return { fetch } as unknown as Fetcher;
}

async function main(): Promise<void> {
  let stage = "start";
  const proxy = await getPlatformProxy<AppEnv["Bindings"]>({
    configPath: "test/wrangler.jsonc",
    persist: false,
    remoteBindings: false,
    envFiles: ["empty.env"],
  });

  try {
    stage = "migrations";
    const migrations = readdirSync("database/migrations")
      .filter((name) => name.endsWith(".sql"))
      .sort();
    for (const name of migrations) {
      await applyMigration(proxy.env.DB, join("database/migrations", name));
    }

    const assets = createAssetsFetcher();
    // getPlatformProxy's ctx predates newer workers-types ExecutionContext members.
    const ctx = proxy.ctx as unknown as ExecutionContext;
    mock.module("cloudflare:sockets", () => ({
      connect(): never {
        throw new Error("Unexpected IMAP socket in deployment test");
      },
    }));
    // Static import loads cloudflare:sockets before Bun can install the mock.
    const { default: worker } = await import("../src/index");

    const env = {
      ...proxy.env,
      ASSETS: assets,
      GOOGLE_CLIENT_ID: "test-client-id",
      GOOGLE_CLIENT_SECRET: "test-client-secret",
      GOOGLE_REDIRECT_URI: "http://localhost/auth/google/callback",
      GMAIL_TOKEN_ENCRYPTION_KEY: "test-gmail-token-key",
    } as AppEnv["Bindings"];

    const request = async (
      path: string,
      init: RequestInit = {},
    ): Promise<Response> => {
      stage = path;
      return worker.fetch(
        new Request(`http://localhost${path}`, init),
        env,
        ctx,
      );
    };

    const htmlRequest = async (
      path: string,
      init: RequestInit = {},
    ): Promise<Response> =>
      request(path, {
        ...init,
        headers: { accept: "text/html", ...init.headers },
      });

    const assertIndex = async (
      response: Response,
      label: string,
    ): Promise<void> => {
      expectEqual(response.status, 200, `${label} status`);
      assert(
        response.headers.get("content-type")?.startsWith("text/html") === true,
        `${label} is not HTML`,
      );
      expectEqual(await response.text(), INDEX_HTML, `${label} index body`);
    };

    stage = "frontend-brand";
    assert(
      INDEX_HTML.includes("<title>K.A.S</title>"),
      "frontend index missing K.A.S title",
    );

    stage = "root-json";
    const rootJson = await request("/", {
      headers: { accept: "application/json" },
    });
    expectEqual(rootJson.status, 200, "JSON root status");
    assert(
      rootJson.headers.get("content-type")?.includes("application/json") ===
        true,
      "JSON root is not JSON",
    );
    const rootBody = (await rootJson.json()) as Envelope;
    expectEqual(rootBody.code, 200, "JSON root envelope code");
    expectEqual(
      rootBody.message,
      "Service is healthy",
      "JSON root envelope message",
    );
    const rootData = rootBody.data;
    assert(
      rootData !== null && typeof rootData === "object",
      "JSON root data is not an object",
    );
    expectEqual(
      "name" in rootData ? rootData.name : undefined,
      "kasv2-backend",
      "JSON root service name",
    );
    expectEqual(
      "status" in rootData ? rootData.status : undefined,
      "ok",
      "JSON root service status",
    );
    expectEqual(
      "version" in rootData ? rootData.version : undefined,
      EXPECTED_APP_VERSION,
      "JSON root app version",
    );

    stage = "root-html";
    await assertIndex(await htmlRequest("/"), "HTML root");

    stage = "spa-content-negotiation";
    for (const path of [
      "/transactions",
      "/categories",
      "/income-schedules",
    ]) {
      await assertIndex(await htmlRequest(path), `HTML ${path}`);
      const apiResponse = await request(path, {
        headers: { accept: "application/json" },
      });
      expectEqual(apiResponse.status, 401, `JSON ${path} status`);
      const body = (await apiResponse.json()) as Envelope;
      expectEqual(body.code, 401, `JSON ${path} envelope code`);
    }

    stage = "frontend-fallback";
    for (const path of [
      "/login",
      "/auth/callback",
      "/analytics",
      "/settings",
      "/unknown-frontend-page",
    ]) {
      await assertIndex(await htmlRequest(path), `fallback ${path}`);
    }

    stage = "docs";
    const docsHtml = await htmlRequest("/docs");
    expectEqual(docsHtml.status, 200, "docs HTML status");
    assert(
      docsHtml.headers.get("content-type")?.startsWith("text/html") === true,
      "docs HTML content type",
    );
    const docsBody = await docsHtml.text();
    assert(docsBody.includes("K.A.S API"), "docs HTML missing API title");
    assert(
      docsBody.includes("/docs/openapi.json"),
      "docs HTML missing document path",
    );

    const openApiResponse = await request("/docs/openapi.json", {
      headers: { accept: "application/json" },
    });
    expectEqual(openApiResponse.status, 200, "OpenAPI status");
    const openApi = (await openApiResponse.json()) as OpenApiDocument;
    expectEqual(openApi.openapi, "3.1.0", "OpenAPI version");
    expectEqual(
      openApi.info?.version,
      EXPECTED_APP_VERSION,
      "OpenAPI app version",
    );
    expectEqual(
      openApi.info?.version,
      "version" in rootData ? rootData.version : undefined,
      "Health and OpenAPI app version match",
    );
    const rootOperation = openApi.paths?.["/"]?.get;
    assert(rootOperation !== undefined, "OpenAPI root GET missing");
    const rootContent = rootOperation.responses?.["200"]?.content ?? {};
    assert(
      "application/json" in rootContent,
      "OpenAPI root missing application/json",
    );
    assert("text/html" in rootContent, "OpenAPI root missing text/html");
    const rootJsonContent: unknown = rootContent["application/json"];
    assert(
      rootJsonContent !== null &&
        typeof rootJsonContent === "object" &&
        "schema" in rootJsonContent,
      "OpenAPI root JSON schema missing",
    );
    const rootJsonSchema: unknown = rootJsonContent.schema;
    assert(
      rootJsonSchema !== null && typeof rootJsonSchema === "object",
      "OpenAPI root JSON schema missing",
    );
    const envelopeProperties: unknown =
      "properties" in rootJsonSchema ? rootJsonSchema.properties : undefined;
    assert(
      envelopeProperties !== null &&
        typeof envelopeProperties === "object" &&
        "data" in envelopeProperties,
      "OpenAPI root data schema missing",
    );
    const rootDataSchema: unknown = envelopeProperties.data;
    assert(
      rootDataSchema !== null && typeof rootDataSchema === "object",
      "OpenAPI root data schema missing",
    );
    const requiredFields: unknown =
      "required" in rootDataSchema ? rootDataSchema.required : undefined;
    assert(
      Array.isArray(requiredFields) && requiredFields.includes("version"),
      "OpenAPI root version required missing",
    );
    const dataProperties: unknown =
      "properties" in rootDataSchema ? rootDataSchema.properties : undefined;
    assert(
      dataProperties !== null &&
        typeof dataProperties === "object" &&
        "version" in dataProperties,
      "OpenAPI root version property missing",
    );

    stage = "real-asset";
    const assetName = readdirSync(join(DIST_DIR, "assets")).find((name) =>
      name.endsWith(".js"),
    );
    assert(assetName !== undefined, "frontend dist has no JS asset");
    const assetResponse = await request(`/assets/${assetName}`, {
      headers: { accept: "*/*" },
    });
    expectEqual(assetResponse.status, 200, "real asset status");
    const assetBytes = Buffer.from(await assetResponse.arrayBuffer());
    assert(
      assetBytes.equals(readFileSync(join(DIST_DIR, "assets", assetName))),
      "real asset body",
    );

    stage = "missing-asset";
    const missingAsset = await request("/assets/does-not-exist.js", {
      headers: { accept: "*/*" },
    });
    expectEqual(missingAsset.status, 404, "missing asset status");
    assert(
      (await missingAsset.text()) !== INDEX_HTML,
      "missing asset unexpectedly returned index",
    );

    stage = "missing-html-asset";
    const missingHtmlAsset = await request("/assets/does-not-exist.js", {
      headers: { accept: "text/html" },
    });
    expectEqual(missingHtmlAsset.status, 404, "HTML missing asset status");
    assert(
      (await missingHtmlAsset.text()) !== INDEX_HTML,
      "HTML missing asset unexpectedly returned index",
    );

    stage = "non-get-fallback";
    const posted = await htmlRequest("/unknown-frontend-page", {
      method: "POST",
    });
    expectEqual(posted.status, 404, "POST fallback status");
    assert(
      (await posted.text()) !== INDEX_HTML,
      "POST unexpectedly returned index",
    );

    stage = "api-prefix";
    const unknownTransaction = await htmlRequest(
      "/transactions/not-a-page",
    );
    expectEqual(unknownTransaction.status, 401, "unknown transaction status");
    const unknownTransactionBody =
      (await unknownTransaction.json()) as Envelope;
    expectEqual(
      unknownTransactionBody.code,
      401,
      "unknown transaction envelope code",
    );

    const unknownDocs = await htmlRequest("/docs/not-a-page");
    expectEqual(unknownDocs.status, 404, "unknown docs status");
    const unknownDocsBody = (await unknownDocs.json()) as Envelope;
    expectEqual(unknownDocsBody.code, 404, "unknown docs envelope code");
    expectEqual(
      unknownDocsBody.message,
      "Route not found",
      "unknown docs envelope message",
    );

    stage = "head-fallback";
    const headResponse = await htmlRequest("/unknown-frontend-page", {
      method: "HEAD",
    });
    expectEqual(headResponse.status, 200, "HEAD fallback status");
    assert(
      headResponse.headers.get("content-type")?.startsWith("text/html") ===
        true,
      "HEAD fallback content type",
    );
    expectEqual(await headResponse.text(), "", "HEAD fallback body");

    stage = "done";
    console.log("deployment integration: ok");
  } finally {
    await proxy.dispose();
  }
}

main().catch((error: unknown) => {
  const message =
    error instanceof Error ? error.stack ?? error.message : String(error);
  console.error(`deployment integration failed: ${message}`);
  process.exitCode = 1;
});
