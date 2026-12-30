export interface EmailParserPlugin {
  readonly id: string;
  readonly version: string;
  readonly senderDomains: readonly string[];
  parse(
    rawEmail: string,
  ): ParsedEmailBatch | null | Promise<ParsedEmailBatch | null>;
}

export interface ParsedEmailTransaction {
  readonly kind: "income" | "expense" | "transfer";
  readonly amount: number;
  readonly currency: string;
  readonly merchant: string | null;
  readonly postedAt: string;
  readonly externalRef: string;
  readonly receivedAt: string;
}

export type ParsedEmailBatch = readonly [
  ParsedEmailTransaction,
  ...ParsedEmailTransaction[],
];

export type ParserDispatch =
  | {
      readonly status: "parsed";
      readonly plugin: EmailParserPlugin;
      readonly transactions: ParsedEmailBatch;
    }
  | {
      readonly status: "failed";
      readonly plugin: EmailParserPlugin;
      readonly error: unknown;
    }
  | { readonly status: "ignored" }
  | { readonly status: "unregistered" };

export type AutomaticParserDispatch = Exclude<
  ParserDispatch,
  { readonly status: "unregistered" }
>;
