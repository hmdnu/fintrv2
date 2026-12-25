import type {
  OpenApiDocument,
  PathsObject,
  TagObject,
} from "@scalar/types/openapi/3.1";

export interface DocsModule {
  tag: TagObject;
  paths: PathsObject;
}

export type ScalarDocument = Pick<
  OpenApiDocument,
  "openapi" | "info" | "tags" | "paths" | "components"
>;
