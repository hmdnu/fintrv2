const API_PREFIXES = [
  "/auth/google",
  "/auth/me",
  "/auth/logout",
  "/balances",
  "/cashflow",
  "/categories",
  "/docs",
  "/gmail",
  "/income-schedules",
  "/reports",
  "/timezones",
  "/transactions",
] as const;

const SPA_PATHS: Record<string, true> = {
  "/transactions": true,
  "/categories": true,
  "/income-schedules": true,
  "/analytics": true,
  "/settings": true,
};

function acceptsHtml(request: Request): boolean {
  return request.headers.get("accept")?.includes("text/html") ?? false;
}

function matchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export function isApiRequest(request: Request): boolean {
  const { pathname } = new URL(request.url);
  if (pathname === "/auth/callback") {
    return false;
  }
  if (pathname === "/") {
    return !acceptsHtml(request);
  }
  if (acceptsHtml(request) && SPA_PATHS[pathname] === true) {
    return false;
  }
  return API_PREFIXES.some((prefix) => matchesPrefix(pathname, prefix));
}

export async function serveFrontend(
  request: Request,
  assets: Fetcher,
): Promise<Response> {
  const { pathname } = new URL(request.url);
  const response = await assets.fetch(request);
  if (pathname === "/index.html" || pathname.startsWith("/assets/")) {
    return response;
  }
  if (
    response.status !== 404 ||
    !acceptsHtml(request) ||
    (request.method !== "GET" && request.method !== "HEAD")
  ) {
    return response;
  }

  const indexUrl = new URL("/index.html", request.url);
  return assets.fetch(
    new Request(indexUrl.href, {
      method: request.method,
      headers: request.headers,
    }),
  );
}
