import { verifyRelease } from "../scripts/verify-release";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(`Assertion: ${message}`);
  }
}

function expectThrow(action: () => unknown, expectedMessage: string): void {
  try {
    action();
  } catch (error) {
    assert(error instanceof Error, "Expected an Error instance");
    assert(
      error.message.includes(expectedMessage),
      `Expected error containing ${expectedMessage}, got ${error.message}`,
    );
    return;
  }
  throw new Error(`Expected error containing ${expectedMessage}`);
}

const verifiedTag = verifyRelease("0.1.0", "0.1.0", "v0.1.0", "tag");
assert(verifiedTag === "v0.1.0", "Matching release tag was not accepted");

expectThrow(
  () => verifyRelease("0.1.0", "0.1.0", "v0.2.0", "tag"),
  "Release tag v0.2.0 does not match v0.1.0",
);
expectThrow(
  () => verifyRelease("0.1.0", "0.0.0", "v0.1.0", "tag"),
  "Frontend version 0.0.0 does not match backend version 0.1.0",
);
expectThrow(
  () => verifyRelease("0.1.0", "0.1.0", "0.1.0", "tag"),
  "Expected vMAJOR.MINOR.PATCH",
);
expectThrow(
  () => verifyRelease("1.0", "1.0", "v1.0.0", "tag"),
  "Expected MAJOR.MINOR.PATCH",
);
expectThrow(
  () => verifyRelease("0.1.0", "0.1.0", "main", "branch"),
  "GITHUB_REF_TYPE=tag",
);

console.log("release-version integration: ok");
