export function isUniqueViolation(err: unknown): boolean {
  if (!(err instanceof Error)) {
    return false;
  }
  if (/unique constraint failed/i.test(err.message)) {
    return true;
  }
  return err.cause !== undefined && isUniqueViolation(err.cause);
}
