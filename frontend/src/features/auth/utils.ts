const RETURN_TO_KEY = "fintr.returnTo";

export function normalizeReturnTo(value: unknown): string {
  if (
    typeof value !== "string" ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\")
  ) {
    return "/";
  }

  try {
    const url = new URL(value, window.location.origin);
    if (
      url.origin !== window.location.origin ||
      url.pathname === "/login" ||
      url.pathname === "/auth/callback"
    ) {
      return "/";
    }
    return url.pathname + url.search + url.hash;
  } catch {
    return "/";
  }
}

export function saveReturnTo(value: unknown): void {
  window.sessionStorage.setItem(RETURN_TO_KEY, normalizeReturnTo(value));
}

export function readReturnTo(): string {
  return normalizeReturnTo(window.sessionStorage.getItem(RETURN_TO_KEY));
}

export function clearReturnTo(): void {
  window.sessionStorage.removeItem(RETURN_TO_KEY);
}
