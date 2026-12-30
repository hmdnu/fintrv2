import type { EmailParserPlugin } from "../engine/email-parser-plugin";
import { BcaEmailParser } from "./bca-email-parser";
import { ShopeePayEmailParser } from "./shopeepay-email-parser";

export const EMAIL_PARSER_PLUGINS: readonly EmailParserPlugin[] = [
  new BcaEmailParser(),
  new ShopeePayEmailParser(),
];
