import { readFileSync } from "node:fs";
import { z } from "zod";

const versionSchema = z
  .string()
  .regex(/^\d+\.\d+\.\d+$/, "Expected MAJOR.MINOR.PATCH");
const tagSchema = z
  .string()
  .regex(/^v\d+\.\d+\.\d+$/, "Expected vMAJOR.MINOR.PATCH");
const manifestSchema = z.object({ version: z.unknown() });

export function verifyRelease(
  backendVersion: unknown,
  frontendVersion: unknown,
  refName: unknown,
  refType: unknown,
): string {
  const backend = versionSchema.parse(backendVersion);
  const frontend = versionSchema.parse(frontendVersion);
  if (backend !== frontend) {
    throw new Error(
      `Frontend version ${frontend} does not match backend version ${backend}`,
    );
  }
  if (refType !== "tag") {
    throw new Error("Release verification requires GITHUB_REF_TYPE=tag");
  }
  const tag = tagSchema.parse(refName);
  const expectedTag = `v${backend}`;
  if (tag !== expectedTag) {
    throw new Error(`Release tag ${tag} does not match ${expectedTag}`);
  }
  return expectedTag;
}

function readManifest(path: URL) {
  return manifestSchema.parse(JSON.parse(readFileSync(path, "utf8")));
}

if (import.meta.main) {
  const backend = readManifest(new URL("../package.json", import.meta.url));
  const frontend = readManifest(
    new URL("../../frontend/package.json", import.meta.url),
  );
  const tag = verifyRelease(
    backend.version,
    frontend.version,
    process.env.GITHUB_REF_NAME,
    process.env.GITHUB_REF_TYPE,
  );
  console.log(`Release tag verified: ${tag}`);
}
