# Email parser plugins

Parser plugins convert one raw email into finance transactions. The engine in `src/modules/gmail/engine/` owns IMAP, sender search, cursors, encryption, raw-event storage, replay, deduplication, and transaction writes. Finance features consume the resulting transaction rows and need no parser-specific changes.

Plugins are TypeScript objects registered at compile time. Cloudflare Workers does not load parser packages or discover parser files at runtime.

## Add a parser

A normal text-only parser change edits only three files:

1. `src/modules/gmail/parsers/<source>-email-parser.ts`
2. `src/modules/gmail/parsers/index.ts`
3. `test/<source>-email-parser.integration.ts`

PDF attachment parsers also extend `src/libs/email-mime.lib.ts` to expose binary attachments. Asynchronous PDF extraction passes attachment bytes to bundled extraction code, never a URL.

Do not edit `src/modules/gmail/engine/gmail.service.ts`, the IMAP client, shared engine tests, finance services, Worker cron, or database schemas for a normal parser addition.

### 1. Implement the plugin

This complete example parses a synthetic wallet text format. Replace its field extraction with the real source format.

```ts
// src/modules/gmail/parsers/wallet-email-parser.ts
import { extractEmailText } from "../../../libs/email-mime.lib";
import { parseReceivedAt } from "../../../libs/email.lib";
import type {
  EmailParserPlugin,
  ParsedEmailBatch,
} from "../engine/email-parser-plugin";

function readValue(units: readonly string[], label: string): string | null {
  const prefix = `${label}:`;
  const unit = units.find((candidate) => candidate.startsWith(prefix));
  if (!unit) {
    return null;
  }
  return unit.slice(prefix.length).trim() || null;
}

export class WalletEmailParser implements EmailParserPlugin {
  readonly id = "wallet";
  readonly version = "wallet-text-v1";
  readonly senderDomains = ["wallet.example"] as const;

  parse(rawEmail: string): ParsedEmailBatch | null {
    const { units, dateHeader } = extractEmailText(rawEmail);
    const reference = readValue(units, "Reference");
    const amountText = readValue(units, "Amount");
    const postedAtText = readValue(units, "Posted at");

    if (reference === null && amountText === null && postedAtText === null) {
      return null;
    }
    if (reference === null || amountText === null || postedAtText === null) {
      throw new Error("Malformed wallet transaction email");
    }

    const amountMatch = /^IDR ([0-9]+)$/.exec(amountText);
    const postedAtEpoch = Date.parse(postedAtText);
    if (amountMatch === null || !Number.isFinite(postedAtEpoch)) {
      throw new Error("Malformed wallet transaction email");
    }

    const postedAt = new Date(postedAtEpoch).toISOString();
    if (postedAt !== postedAtText) {
      throw new Error("Wallet posted at must be canonical UTC ISO");
    }

    return [
      {
        kind: "income",
        amount: Number(amountMatch[1]),
        currency: "IDR",
        merchant: "Synthetic Wallet",
        postedAt,
        externalRef: reference,
        receivedAt: parseReceivedAt(dateHeader, postedAt),
      },
    ];
  }
}
```

Shared MIME helpers are in `src/libs/email-mime.lib.ts`:

- `extractEmailText(rawEmail)` returns normalized text `units` and the `Date` header.
- `EmailMimeError` reports malformed MIME without including email contents.

Shared parser helpers are in `src/libs/email.lib.ts`:

- `normalizeWhitespace(value)` normalizes parser text.
- `parseReceivedAt(dateHeader, postedAt)` returns a canonical UTC receipt timestamp.
- `readLabelValue(units, label, knownLabels)` reads inline or following label values.
- `parseJakartaDateTime(value)` validates and canonicalizes a Jakarta timestamp.

Shared month and Jakarta offset constants are in `src/constants/date.constants.ts`.

### 2. Register the plugin

Add one import and one array entry in `src/modules/gmail/parsers/index.ts`:

```ts
import type { EmailParserPlugin } from "../engine/email-parser-plugin";
import { BcaEmailParser } from "./bca-email-parser";
import { WalletEmailParser } from "./wallet-email-parser";

export const EMAIL_PARSER_PLUGINS: readonly EmailParserPlugin[] = [
  new BcaEmailParser(),
  new WalletEmailParser(),
];
```

The default Worker and cron factories use this array automatically. Tests can inject an explicit array through `AppOptions.parserPlugins`.

### 3. Add synthetic tests

Create `test/wallet-email-parser.integration.ts` with redacted synthetic emails. Cover:

- Relevant income, expense, and transfer formats supported by the parser.
- Irrelevant email returning `null`.
- Malformed recognized email throwing a sanitized error.
- Multiple transactions from one email where supported.
- Stable references and canonical timestamps.
- Duplicate email handling through the Gmail engine when ingestion behavior changes.

Never commit real `.eml` files, credentials, personal data, card data, or unredacted bank email.

## Plugin contract

The contract lives in `src/modules/gmail/engine/email-parser-plugin.ts`. `EmailParserPlugin` requires:

```ts
interface EmailParserPlugin {
  readonly id: string;
  readonly version: string;
  readonly senderDomains: readonly string[];
  parse(
    rawEmail: string,
  ): ParsedEmailBatch | null | Promise<ParsedEmailBatch | null>;
}
```

Each returned transaction has:

| Field | Contract |
|---|---|
| `kind` | `income`, `expense`, or `transfer` |
| `amount` | Positive safe-integer minor units |
| `currency` | Trimmed uppercase three-letter code |
| `merchant` | `null` or trimmed text from 1 to 500 characters |
| `postedAt` | Canonical UTC ISO datetime |
| `externalRef` | Trimmed text from 1 to 200 characters |
| `receivedAt` | Canonical UTC ISO datetime |

A batch contains 1 to 64 transactions. External references must be unique within a batch. Produce canonical timestamps with `new Date(epoch).toISOString()`.

The registry validates every result before any transaction write. Invalid output becomes a failed parse dispatch. It never creates a transaction.

## Ownership and routing

- Parser IDs are permanent lowercase IDs such as `bca`. Never reuse an ID for a different source.
- Sender domains are lowercase exact domains. Automatic new-message dispatch invokes only plugins declaring a domain found in the `From` header. Parent and subdomain matching is not implicit.
- The combined sender domains drive one IMAP `OR` search. Array order sets priority when plugins share a domain. Put specific formats before generic ones.
- Return `null` when the candidate parser does not recognize the email.
- Throw a sanitized error when a candidate recognizes the format but the email is malformed. Do not include raw email or personal data in the error.
- A plugin failure does not prevent a later candidate from returning a valid result. If no candidate succeeds, the first failure owns the failed raw event.
- Failed new parses store encrypted raw email with the claiming parser ID, current version, and derived failure reason. They do not create transactions.
- Stored retry and replay use the raw event's permanent `parser_id`. They call `parseOwned`, which ignores the current `From` header and never falls back to another parser.
- Unknown parser IDs are left untouched.
- Engine logs contain only parser ID, version, and error class name. Never log raw email or parser error objects.

## Versions, replay, and deduplication

- Keep `version` stable while parsing behavior is unchanged.
- Bump `version` whenever parsing logic changes. Replay selects only raw events owned by that parser whose stored version is null or different.
- Raw email content is purged 30 days after raw-event `created_at` for every status. Purged rows keep metadata and existing transactions, but are not retried or replayed.
- Adding a plugin does not reassign existing raw events and does not replay another parser's rows.
- Registration does not rewind the shared IMAP cursor. Already-passed historical email is not backfilled.
- References must be stable across duplicate emails for the same parser. They do not need a parser prefix.
- Deduplication is per user + parser ID + external reference across all Gmail accounts linked to that user. The same reference can exist once under each different parser.
- Raw-event `receivedAt` comes from the first transaction in the batch.
- Gmail transactions keep origin `gmail` and remain read-only through transaction endpoints.
- Income increases balance, cashflow income, and income reports. Expense increases spending. Transfer remains excluded from income and spending totals.

## Parse function limits

`parse` is pure and may be synchronous or asynchronous. Do not use bindings, database queries, network calls, filesystem access, or raw-email logging. Parser-specific date, amount, merchant, and fee rules belong in the plugin. Shared transport and persistence rules belong in the engine.

Shared engine tests inject explicit plugin arrays. Do not edit them to register a new parser or pin the full static registry list.

## Verify

Run from `backend/`:

```sh
bun run typecheck
bun test/wallet-email-parser.integration.ts
bun test/parser-plugins.integration.ts
bun test/bca-email-parser.integration.ts
bun test/imap-client.integration.ts
bun test/gmail-accounts.integration.ts
```

Use synthetic redacted fixtures and isolated local D1. Do not use remote migrations or deploy as parser verification.
