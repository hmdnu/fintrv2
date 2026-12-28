import { vi, type Mock } from "vitest";

export type FetchHandler = (
  url: string,
  init: RequestInit,
) => Response | Promise<Response>;

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export function stubFetch(handler: FetchHandler): Mock {
  const fetchMock = vi.fn(
    (input: RequestInfo | URL, init?: RequestInit): Promise<Response> =>
      Promise.resolve(
        handler(
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url,
          init ?? {},
        ),
      ),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}
