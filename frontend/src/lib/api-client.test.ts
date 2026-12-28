import { describe, expect, it, vi } from "vitest";
import { ApiError, apiFetch, parseApiEnvelope } from "./api-client";

function caught(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error("Expected function to throw");
}

describe("parseApiEnvelope", () => {
  it("returns data from a successful envelope", () => {
    expect(
      parseApiEnvelope({ code: 200, message: "OK", data: { value: 7 } }, 200),
    ).toEqual({ value: 7 });
  });

  it("preserves status, reason, and issues from an error envelope", () => {
    const issues = [
      { code: "invalid_type", path: ["amount"], message: "Required" },
    ];
    const error = caught(() =>
      parseApiEnvelope(
        {
          code: 400,
          message: "Invalid request",
          data: { reason: "invalid_transaction", issues },
        },
        400,
      ),
    );

    expect(error).toBeInstanceOf(ApiError);
    if (!(error instanceof ApiError)) return;
    expect(error.status).toBe(400);
    expect(error.reason).toBe("invalid_transaction");
    expect(error.issues).toEqual(issues);
  });

  it("handles a null error data payload", () => {
    const error = caught(() =>
      parseApiEnvelope(
        { code: 401, message: "Unauthorized", data: null },
        401,
      ),
    );
    expect(error).toBeInstanceOf(ApiError);
    if (!(error instanceof ApiError)) return;
    expect(error.reason).toBeNull();
    expect(error.issues).toEqual([]);
  });
});

describe("apiFetch", () => {
  it("follows the 401 skip and redirect-event rule", async () => {
    const listener = vi.fn();
    const controller = new AbortController();
    window.addEventListener("fintr:unauthorized", listener, {
      signal: controller.signal,
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json(
          { code: 401, message: "Unauthorized", data: null },
          { status: 401 },
        ),
      ),
    );

    try {
      await expect(
        apiFetch("/auth/me", { skipAuthRedirect: true }),
      ).rejects.toMatchObject({ status: 401 });
      expect(listener).not.toHaveBeenCalled();

      await expect(apiFetch("/balances")).rejects.toMatchObject({
        status: 401,
      });
      expect(listener).toHaveBeenCalledTimes(1);
    } finally {
      controller.abort();
    }
  });

  it("uses credentialed JSON requests and strips the custom option", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      Response.json({ code: 200, message: "OK", data: null }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await apiFetch("/transactions", {
      method: "POST",
      body: JSON.stringify({ kind: "expense" }),
      skipAuthRedirect: true,
    });

    const [path, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const headers = new Headers(init.headers);
    expect(path).toBe("/transactions");
    expect(init.credentials).toBe("include");
    expect(headers.get("Accept")).toBe("application/json");
    expect(headers.get("Content-Type")).toBe("application/json");
    expect(init).not.toHaveProperty("skipAuthRedirect");
  });

  it("prefixes request URLs with API_BASE_URL", async () => {
    vi.stubEnv("API_BASE_URL", "http://api.example.test/");
    const fetchMock = vi.fn().mockResolvedValue(
      Response.json({ code: 200, message: "OK", data: null }),
    );
    vi.stubGlobal("fetch", fetchMock);

    try {
      await apiFetch("transactions");

      const [path, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(path).toBe("http://api.example.test/transactions");
      expect(init.credentials).toBe("include");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("keeps Gmail credential 401 responses out of the global logout", async () => {
    const listener = vi.fn();
    const controller = new AbortController();
    window.addEventListener("fintr:unauthorized", listener, {
      signal: controller.signal,
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json(
          {
            code: 401,
            message: "Gmail IMAP authentication failed",
            data: { reason: "gmail_authentication_failed" },
          },
          { status: 401 },
        ),
      ),
    );

    try {
      await expect(
        apiFetch("/gmail/accounts/connect", { method: "POST" }),
      ).rejects.toMatchObject({
        status: 401,
        reason: "gmail_authentication_failed",
      });
      expect(listener).not.toHaveBeenCalled();
    } finally {
      controller.abort();
    }
  });

  it("redirects malformed 401 JSON and envelopes", async () => {
    const listener = vi.fn();
    const controller = new AbortController();
    window.addEventListener("fintr:unauthorized", listener, {
      signal: controller.signal,
    });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("not-json", { status: 401 }))
      .mockResolvedValueOnce(
        Response.json(
          { code: 401, message: "Unauthorized" },
          { status: 401 },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    try {
      await expect(apiFetch("/auth/me")).rejects.toMatchObject({ status: 0 });
      await expect(apiFetch("/auth/me")).rejects.toMatchObject({ status: 0 });
      expect(listener).toHaveBeenCalledTimes(2);
    } finally {
      controller.abort();
    }
  });
});
