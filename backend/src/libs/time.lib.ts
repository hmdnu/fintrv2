export function nowIso(): string {
  return new Date().toISOString();
}

export function isoFromEpoch(epochMilliseconds: number): string {
  return new Date(epochMilliseconds).toISOString();
}
