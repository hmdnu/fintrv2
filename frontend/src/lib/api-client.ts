export type ApiEnvelope<T> = {
  readonly code: number;
  readonly message: string;
  readonly data: T;
};

export type ApiIssue = {
  readonly code?: string;
  readonly path: readonly (string | number)[];
  readonly message: string;
};

export interface ApiRequestInit extends RequestInit {
  skipAuthRedirect?: boolean;
}

export class ApiError extends Error {
  readonly status: number;
  readonly reason: string | null;
  readonly issues: readonly ApiIssue[];

  constructor(
    status: number,
    message: string,
    options?: { reason?: string | null; issues?: readonly ApiIssue[] },
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.reason = options?.reason ?? null;
    this.issues = options?.issues ?? [];
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function parseIssues(value: unknown): readonly ApiIssue[] {
  if (!Array.isArray(value)) return [];

  const issues: ApiIssue[] = [];
  for (const item of value) {
    const issue = asRecord(item);
    if (
      !issue ||
      typeof issue.message !== "string" ||
      !Array.isArray(issue.path) ||
      !issue.path.every(
        (part) => typeof part === "string" || typeof part === "number",
      )
    ) {
      continue;
    }
    issues.push({
      code: typeof issue.code === "string" ? issue.code : undefined,
      path: issue.path as (string | number)[],
      message: issue.message,
    });
  }
  return issues;
}

export function parseApiEnvelope<T>(payload: unknown, status: number): T {
  const envelope = asRecord(payload);
  if (
    !envelope ||
    typeof envelope.code !== "number" ||
    typeof envelope.message !== "string" ||
    !("data" in envelope)
  ) {
    throw new ApiError(0, "Invalid server response");
  }

  if (status < 200 || status >= 300 || envelope.code !== status) {
    const data = asRecord(envelope.data);
    throw new ApiError(status, envelope.message || "Request failed", {
      reason: typeof data?.reason === "string" ? data.reason : null,
      issues: parseIssues(data?.issues),
    });
  }

  return envelope.data as T;
}

function dispatchUnauthorized(
  status: number,
  skip: boolean,
  error?: unknown,
): void {
  if (status !== 401 || skip) return;
  if (
    error instanceof ApiError &&
    error.reason === "gmail_authentication_failed"
  ) {
    return;
  }
  window.dispatchEvent(new Event("fintr:unauthorized"));
}

function resolveApiUrl(path: string): string {
  const baseUrl = import.meta.env.API_BASE_URL?.replace(/\/+$/, "");
  if (!baseUrl) return path;
  return `${baseUrl}${path.startsWith("/") ? path : `/${path}`}`;
}

export async function apiFetch<T>(
  path: string,
  init: ApiRequestInit = {},
): Promise<T> {
  const { skipAuthRedirect = false, ...requestInit } = init;
  const headers = new Headers(requestInit.headers);
  headers.set("Accept", "application/json");
  if (requestInit.body !== undefined && requestInit.body !== null) {
    headers.set("Content-Type", "application/json");
  }

  let response: Response;
  try {
    response = await fetch(resolveApiUrl(path), {
      ...requestInit,
      credentials: "include",
      headers,
    });
  } catch {
    throw new ApiError(0, "Unable to connect to the server");
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    const error = new ApiError(0, "Invalid server response");
    dispatchUnauthorized(response.status, skipAuthRedirect, error);
    throw error;
  }

  try {
    return parseApiEnvelope<T>(payload, response.status);
  } catch (error) {
    dispatchUnauthorized(response.status, skipAuthRedirect, error);
    throw error;
  }
}
