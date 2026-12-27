import type { EmailParserPlugin } from "./email-parser-plugin";
import { BcaEmailParser } from "./bca-email-parser";

export const EMAIL_PARSER_PLUGINS: readonly EmailParserPlugin[] = [
  new BcaEmailParser(),
];
