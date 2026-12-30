export function normalizeSearch(value: string): string {
  return value.trim().toLowerCase();
}

export function matchesNormalizedSearch(
  values: readonly string[],
  normalizedSearch: string,
): boolean {
  if (normalizedSearch.length === 0) {
    return true;
  }
  return values.some((value) =>
    value.toLowerCase().includes(normalizedSearch),
  );
}
