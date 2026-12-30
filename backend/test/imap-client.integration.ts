import {
  ImapClientService,
  ImapError,
  type ImapErrorCode,
  type ImapSocket,
  type ImapTransport,
} from "../src/modules/gmail/engine/services/imap-client.service";

const EMAIL = "client@example.com";
const APP_PASSWORD = "abcd efgh ijkl mnop";
const SENDER_DOMAIN = "bca.co.id";

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8");

type FakeMessage = { uid: number; rawEmail: string };

type ScriptOptions = {
  uidValidity: number;
  uidNext: number;
  messages?: FakeMessage[];
  loginFailure?: boolean;
  examineStatus?: string;
  searchStatus?: string;
  fetchWithoutLiteral?: boolean;
  truncateLiteral?: boolean;
  omitUidValidity?: boolean;
  omitUidNext?: boolean;
};

type CommandHandler = (server: FakeServer, command: string) => void;

class FakeServer {
  readonly commands: string[] = [];
  readonly transport: ImapTransport;
  closed = false;
  private controller!: ReadableStreamDefaultController<Uint8Array>;

  constructor(
    private readonly handler: CommandHandler,
    greeting = "* OK imap.gmail.com ready\r\n",
  ) {
    const readable = new ReadableStream<Uint8Array>({
      start: (controller) => {
        this.controller = controller;
      },
    });
    const socket: ImapSocket = {
      readable,
      writable: new WritableStream<Uint8Array>({
        write: (chunk) => {
          for (const line of decoder.decode(chunk).split("\r\n")) {
            if (line === "") continue;
            this.commands.push(line);
            this.handler(this, line);
          }
        },
      }),
      close: async () => {
        this.closed = true;
        this.finish();
      },
    };
    this.transport = () => socket;
    this.send(greeting);
  }

  send(data: string | Uint8Array): void {
    this.controller.enqueue(typeof data === "string" ? encoder.encode(data) : data);
  }

  finish(): void {
    try {
      this.controller.close();
    } catch {
      // The stream is already closed.
    }
  }
}

function createScript(options: ScriptOptions): CommandHandler {
  const messages = options.messages ?? [];
  return (server, command) => {
    const [tag = "", verb = "", sub = ""] = command.split(" ");
    if (verb === "LOGIN") {
      server.send(
        options.loginFailure
          ? `${tag} NO [AUTHENTICATIONFAILED] Invalid credentials\r\n`
          : `${tag} OK LOGIN completed\r\n`,
      );
      return;
    }
    if (verb === "EXAMINE") {
      if (options.examineStatus) {
        server.send(`${tag} ${options.examineStatus} EXAMINE failed\r\n`);
        return;
      }
      const lines = [`* ${messages.length} EXISTS`];
      if (!options.omitUidValidity) {
        lines.push(`* OK [UIDVALIDITY ${options.uidValidity}] UIDs valid`);
      }
      if (!options.omitUidNext) {
        lines.push(`* OK [UIDNEXT ${options.uidNext}] Predicted next UID`);
      }
      server.send(
        `${lines.join("\r\n")}\r\n${tag} OK [READ-ONLY] EXAMINE completed\r\n`,
      );
      return;
    }
    if (verb === "UID" && sub === "SEARCH") {
      if (options.searchStatus) {
        server.send(`${tag} ${options.searchStatus} SEARCH failed\r\n`);
        return;
      }
      const range = /UID SEARCH UID (\d+):(\*|\d+)/.exec(command);
      if (range === null) {
        server.send(`${tag} BAD malformed search\r\n`);
        return;
      }
      const min = Number(range[1]);
      const max =
        range[2] === "*" ? Number.POSITIVE_INFINITY : Number(range[2]);
      const uids = messages
        .filter((message) => message.uid >= min && message.uid <= max)
        .map((message) => message.uid);
      server.send(`* SEARCH${uids.map((uid) => ` ${uid}`).join("")}\r\n`);
      server.send(`${tag} OK SEARCH completed\r\n`);
      return;
    }
    if (verb === "UID" && sub === "FETCH") {
      const requested = /UID FETCH (\d+(?:,\d+)*)/.exec(command);
      if (requested === null) {
        server.send(`${tag} BAD malformed fetch\r\n`);
        return;
      }
      let sequence = 1;
      for (const token of requested[1].split(",")) {
        const uid = Number(token);
        const message = messages.find((value) => value.uid === uid);
        if (!message) continue;
        if (options.fetchWithoutLiteral) {
          server.send(`* ${sequence} FETCH (UID ${uid})\r\n`);
          sequence += 1;
          continue;
        }
        const bytes = encoder.encode(message.rawEmail);
        if (options.truncateLiteral) {
          server.send(
            `* ${sequence} FETCH (UID ${uid} BODY[] {${bytes.length + 64}}\r\n`,
          );
          server.send(bytes);
          server.finish();
          return;
        }
        server.send(
          `* ${sequence} FETCH (UID ${uid} BODY[] {${bytes.length}}\r\n`,
        );
        server.send(bytes);
        server.send(")\r\n");
        sequence += 1;
      }
      server.send(`${tag} OK FETCH completed\r\n`);
      return;
    }
    if (verb === "LOGOUT") {
      server.send(`${tag} OK LOGOUT completed\r\n`);
      return;
    }
    server.send(`${tag} BAD unsupported command\r\n`);
  };
}

function rawEmail(subject: string, note: string): string {
  return [
    "From: BCA Notification <noreply@bca.co.id>",
    `To: ${EMAIL}`,
    `Subject: ${subject}`,
    "MIME-Version: 1.0",
    'Content-Type: text/html; charset="UTF-8"',
    "Content-Transfer-Encoding: quoted-printable",
    "Date: Mon, 01 Dec 2025 10:00:00 +0700",
    "",
    "<html><body><table>",
    "<tr><td>Status</td><td>Success</td></tr>",
    `<tr><td>Note</td><td>${note}</td></tr>`,
    "</table></body></html>",
  ].join("\r\n");
}

const RAW_FIRST = rawEmail("Transaction Notification", "braces {5} parens )");
const RAW_SECOND = rawEmail(
  "Transaction Notification 2",
  "utf8 \u2713 line\r\nbreak =3D done",
);

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(`Assertion: ${message}`);
  }
}

function assertEqual(actual: unknown, expected: unknown, message: string): void {
  const actualJson = JSON.stringify(actual);
  const expectedJson = JSON.stringify(expected);
  if (actualJson !== expectedJson) {
    throw new Error(
      `Assertion: ${message}: expected ${expectedJson}, received ${actualJson}`,
    );
  }
}

async function expectImapError(
  work: Promise<unknown>,
  code: ImapErrorCode,
  label: string,
): Promise<ImapError> {
  try {
    await work;
  } catch (error) {
    assert(error instanceof ImapError, `${label}: expected an ImapError`);
    assertEqual(error.code, code, `${label}: error code`);
    assertEqual(error.name, "ImapError", `${label}: error name`);
    return error;
  }
  throw new Error(`Assertion: ${label}: expected the promise to reject`);
}

async function verifyCredentials(): Promise<void> {
  const server = new FakeServer(createScript({ uidValidity: 7, uidNext: 20 }));
  const client = new ImapClientService(server.transport);

  await client.verifyCredentials(EMAIL, APP_PASSWORD);

  assertEqual(
    server.commands,
    [`A0001 LOGIN "${EMAIL}" "${APP_PASSWORD}"`, "A0002 LOGOUT"],
    "verifyCredentials command sequence",
  );
  assert(server.closed, "verifyCredentials closes the socket");
}

async function loginFailure(): Promise<void> {
  const verificationServer = new FakeServer(
    createScript({ uidValidity: 7, uidNext: 20, loginFailure: true }),
  );
  const verificationClient = new ImapClientService(verificationServer.transport);
  const loginError = await expectImapError(
    verificationClient.verifyCredentials(EMAIL, APP_PASSWORD),
    "authentication_failed",
    "verifyCredentials login failure",
  );
  assert(
    !loginError.message.includes(APP_PASSWORD),
    "login error omits the app password",
  );
  assert(!loginError.message.includes(EMAIL), "login error omits the email");
  assert(verificationServer.closed, "failed login closes the socket");
  assertEqual(
    verificationServer.commands,
    [`A0001 LOGIN "${EMAIL}" "${APP_PASSWORD}"`],
    "no commands after failed login",
  );

  const fetchServer = new FakeServer(
    createScript({ uidValidity: 7, uidNext: 20, loginFailure: true }),
  );
  const fetchClient = new ImapClientService(fetchServer.transport);
  await expectImapError(
    fetchClient.fetchBatch(EMAIL, APP_PASSWORD, null, {
      senderDomains: [SENDER_DOMAIN],
      limit: 10,
    }),
    "authentication_failed",
    "fetchBatch login failure",
  );
}

async function initialBatch(): Promise<void> {
  const server = new FakeServer(
    createScript({
      uidValidity: 7,
      uidNext: 12,
      messages: [
        { uid: 5, rawEmail: RAW_SECOND },
        { uid: 2, rawEmail: RAW_FIRST },
      ],
    }),
  );
  const client = new ImapClientService(server.transport);

  const batch = await client.fetchBatch(EMAIL, APP_PASSWORD, null, {
    senderDomains: [SENDER_DOMAIN],
    limit: 10,
  });

  assertEqual(
    batch.messages.map((message) => message.uid),
    [2, 5],
    "initial batch returns ascending UIDs",
  );
  assertEqual(
    batch.messages,
    [
      { uid: 2, rawEmail: RAW_FIRST },
      { uid: 5, rawEmail: RAW_SECOND },
    ],
    "initial batch returns literal payloads",
  );
  assertEqual(batch.uidValidity, 7, "initial batch uidValidity");
  assertEqual(batch.uidNext, 12, "initial batch uidNext");
  assertEqual(batch.scannedThroughUid, 5, "initial batch scannedThroughUid");
  assertEqual(
    server.commands,
    [
      `A0001 LOGIN "${EMAIL}" "${APP_PASSWORD}"`,
      "A0002 EXAMINE INBOX",
      `A0003 UID SEARCH UID 1:* FROM "${SENDER_DOMAIN}"`,
      "A0004 UID FETCH 2,5 (BODY.PEEK[])",
      "A0005 LOGOUT",
    ],
    "initial batch command sequence",
  );
  assert(server.closed, "fetchBatch closes the socket");
}

async function incrementalBatch(): Promise<void> {
  const server = new FakeServer(
    createScript({
      uidValidity: 7,
      uidNext: 12,
      messages: [
        { uid: 2, rawEmail: RAW_FIRST },
        { uid: 5, rawEmail: RAW_SECOND },
      ],
    }),
  );
  const client = new ImapClientService(server.transport);

  const batch = await client.fetchBatch(
    EMAIL,
    APP_PASSWORD,
    { uidValidity: 7, lastUid: 2 },
    { senderDomains: [SENDER_DOMAIN], limit: 10 },
  );

  assertEqual(
    batch.messages.map((message) => message.uid),
    [5],
    "incremental batch skips already scanned UIDs",
  );
  assertEqual(batch.scannedThroughUid, 5, "incremental scannedThroughUid");
  assertEqual(
    server.commands.includes(
      `A0003 UID SEARCH UID 3:* FROM "${SENDER_DOMAIN}"`,
    ),
    true,
    "incremental search starts after the last scanned UID",
  );
  assertEqual(
    server.commands.includes("A0004 UID FETCH 5 (BODY.PEEK[])"),
    true,
    "incremental fetch requests only new UIDs",
  );
}

async function uidValidityChange(): Promise<void> {
  const server = new FakeServer(
    createScript({
      uidValidity: 9,
      uidNext: 12,
      messages: [
        { uid: 2, rawEmail: RAW_FIRST },
        { uid: 5, rawEmail: RAW_SECOND },
      ],
    }),
  );
  const client = new ImapClientService(server.transport);

  const batch = await client.fetchBatch(
    EMAIL,
    APP_PASSWORD,
    { uidValidity: 7, lastUid: 100 },
    { senderDomains: [SENDER_DOMAIN], limit: 10 },
  );

  assertEqual(
    batch.messages.map((message) => message.uid),
    [2, 5],
    "UIDVALIDITY change forces a full search",
  );
  assertEqual(batch.uidValidity, 9, "UIDVALIDITY change reports new validity");
  assertEqual(
    server.commands.includes(
      `A0003 UID SEARCH UID 1:* FROM "${SENDER_DOMAIN}"`,
    ),
    true,
    "UIDVALIDITY change searches from the first UID",
  );
}

async function emptyBatches(): Promise<void> {
  const emptyServer = new FakeServer(
    createScript({ uidValidity: 7, uidNext: 12 }),
  );
  const emptyClient = new ImapClientService(emptyServer.transport);
  const empty = await emptyClient.fetchBatch(EMAIL, APP_PASSWORD, null, {
    senderDomains: [SENDER_DOMAIN],
    limit: 10,
  });
  assertEqual(empty.messages, [], "empty mailbox returns no messages");
  assertEqual(empty.scannedThroughUid, 11, "empty mailbox scannedThroughUid");
  assertEqual(
    emptyServer.commands.some((command) => command.includes("UID FETCH")),
    false,
    "empty search skips the fetch command",
  );

  const caughtUpServer = new FakeServer(
    createScript({
      uidValidity: 7,
      uidNext: 12,
      messages: [{ uid: 2, rawEmail: RAW_FIRST }],
    }),
  );
  const caughtUpClient = new ImapClientService(caughtUpServer.transport);
  const caughtUp = await caughtUpClient.fetchBatch(
    EMAIL,
    APP_PASSWORD,
    { uidValidity: 7, lastUid: 2 },
    { senderDomains: [SENDER_DOMAIN], limit: 10 },
  );
  assertEqual(caughtUp.messages, [], "caught-up cursor returns no messages");
  assertEqual(caughtUp.scannedThroughUid, 11, "caught-up scannedThroughUid");
}

async function limitedBatch(): Promise<void> {
  const server = new FakeServer(
    createScript({
      uidValidity: 7,
      uidNext: 12,
      messages: [
        { uid: 1, rawEmail: RAW_FIRST },
        { uid: 2, rawEmail: RAW_SECOND },
        { uid: 3, rawEmail: RAW_FIRST },
      ],
    }),
  );
  const client = new ImapClientService(server.transport);

  const batch = await client.fetchBatch(EMAIL, APP_PASSWORD, null, {
    senderDomains: [SENDER_DOMAIN],
    limit: 2,
  });

  assertEqual(
    batch.messages.map((message) => message.uid),
    [1, 2],
    "limit caps the returned messages",
  );
  assertEqual(batch.scannedThroughUid, 2, "limit caps scannedThroughUid");
  assertEqual(
    server.commands.includes("A0004 UID FETCH 1,2 (BODY.PEEK[])"),
    true,
    "limit caps the fetched UIDs",
  );
}

async function literalParsing(): Promise<void> {
  const payload = [
    "braces {12}",
    ")",
    "",
    "line with CRLF",
    "  =3D trailing equals =",
    "utf8 \u2713 \u00e9",
  ].join("\r\n");
  const tricky = rawEmail("Tricky literal", payload);
  const server = new FakeServer(
    createScript({
      uidValidity: 3,
      uidNext: 4,
      messages: [
        { uid: 3, rawEmail: tricky },
        { uid: 1, rawEmail: RAW_FIRST },
      ],
    }),
  );
  const client = new ImapClientService(server.transport);

  const batch = await client.fetchBatch(EMAIL, APP_PASSWORD, null, {
    senderDomains: [SENDER_DOMAIN],
    limit: 10,
  });

  assertEqual(
    batch.messages,
    [
      { uid: 1, rawEmail: RAW_FIRST },
      { uid: 3, rawEmail: tricky },
    ],
    "literal parsing preserves exact payload bytes",
  );
  assertEqual(batch.scannedThroughUid, 3, "literal batch scannedThroughUid");
}

async function malformedResponses(): Promise<void> {
  const missingValidity = new FakeServer(
    createScript({ uidValidity: 7, uidNext: 12, omitUidValidity: true }),
  );
  await expectImapError(
    new ImapClientService(missingValidity.transport).fetchBatch(
      EMAIL,
      APP_PASSWORD,
      null,
      { senderDomains: [SENDER_DOMAIN], limit: 10 },
    ),
    "protocol_failed",
    "missing UIDVALIDITY",
  );
  assert(missingValidity.closed, "missing UIDVALIDITY closes the socket");

  const missingNext = new FakeServer(
    createScript({ uidValidity: 7, uidNext: 12, omitUidNext: true }),
  );
  await expectImapError(
    new ImapClientService(missingNext.transport).fetchBatch(
      EMAIL,
      APP_PASSWORD,
      null,
      { senderDomains: [SENDER_DOMAIN], limit: 10 },
    ),
    "protocol_failed",
    "missing UIDNEXT",
  );

  const examineFailure = new FakeServer(
    createScript({ uidValidity: 7, uidNext: 12, examineStatus: "NO" }),
  );
  await expectImapError(
    new ImapClientService(examineFailure.transport).fetchBatch(
      EMAIL,
      APP_PASSWORD,
      null,
      { senderDomains: [SENDER_DOMAIN], limit: 10 },
    ),
    "protocol_failed",
    "failed EXAMINE",
  );

  const searchFailure = new FakeServer(
    createScript({ uidValidity: 7, uidNext: 12, searchStatus: "NO" }),
  );
  await expectImapError(
    new ImapClientService(searchFailure.transport).fetchBatch(
      EMAIL,
      APP_PASSWORD,
      null,
      { senderDomains: [SENDER_DOMAIN], limit: 10 },
    ),
    "protocol_failed",
    "failed search",
  );

  const literallessFetch = new FakeServer(
    createScript({
      uidValidity: 7,
      uidNext: 12,
      messages: [{ uid: 4, rawEmail: RAW_FIRST }],
      fetchWithoutLiteral: true,
    }),
  );
  const literalError = await expectImapError(
    new ImapClientService(literallessFetch.transport).fetchBatch(
      EMAIL,
      APP_PASSWORD,
      null,
      { senderDomains: [SENDER_DOMAIN], limit: 10 },
    ),
    "protocol_failed",
    "fetch without a literal",
  );
  assert(
    !literalError.message.includes("Status"),
    "protocol error omits the email body",
  );

  const truncatedFetch = new FakeServer(
    createScript({
      uidValidity: 7,
      uidNext: 12,
      messages: [{ uid: 4, rawEmail: RAW_FIRST }],
      truncateLiteral: true,
    }),
  );
  await expectImapError(
    new ImapClientService(truncatedFetch.transport).fetchBatch(
      EMAIL,
      APP_PASSWORD,
      null,
      { senderDomains: [SENDER_DOMAIN], limit: 10 },
    ),
    "connection_failed",
    "truncated literal",
  );
}

async function connectionFailures(): Promise<void> {
  const unreachable = new ImapClientService(() => {
    throw new Error("dial failed");
  });
  await expectImapError(
    unreachable.fetchBatch(EMAIL, APP_PASSWORD, null, {
      senderDomains: [SENDER_DOMAIN],
      limit: 10,
    }),
    "connection_failed",
    "unreachable host",
  );

  const byeGreeting = new FakeServer(
    createScript({ uidValidity: 7, uidNext: 12 }),
    "* BYE server shutting down\r\n",
  );
  await expectImapError(
    new ImapClientService(byeGreeting.transport).verifyCredentials(
      EMAIL,
      APP_PASSWORD,
    ),
    "connection_failed",
    "BYE greeting",
  );

  const wrongGreeting = new FakeServer(
    createScript({ uidValidity: 7, uidNext: 12 }),
    "220 smtp.example.com ready\r\n",
  );
  await expectImapError(
    new ImapClientService(wrongGreeting.transport).verifyCredentials(
      EMAIL,
      APP_PASSWORD,
    ),
    "protocol_failed",
    "non-IMAP greeting",
  );

  const silentServer = new FakeServer(
    createScript({ uidValidity: 7, uidNext: 12 }),
    "",
  );
  silentServer.finish();
  await expectImapError(
    new ImapClientService(silentServer.transport).verifyCredentials(
      EMAIL,
      APP_PASSWORD,
    ),
    "connection_failed",
    "closed before greeting",
  );
}

async function zeroLimit(): Promise<void> {
  const server = new FakeServer(
    createScript({
      uidValidity: 7,
      uidNext: 12,
      messages: [{ uid: 4, rawEmail: RAW_FIRST }],
    }),
  );
  const client = new ImapClientService(server.transport);

  const batch = await client.fetchBatch(EMAIL, APP_PASSWORD, null, {
    senderDomains: [SENDER_DOMAIN],
    limit: 0,
  });

  assertEqual(batch.messages, [], "zero limit returns no messages");
  assertEqual(batch.scannedThroughUid, 11, "zero limit scannedThroughUid");
  assertEqual(
    server.commands.some((command) => command.includes("UID SEARCH")),
    false,
    "zero limit skips the search command",
  );
}

async function multipleSenderDomains(): Promise<void> {
  const twoServer = new FakeServer(
    createScript({
      uidValidity: 7,
      uidNext: 12,
      messages: [{ uid: 2, rawEmail: RAW_FIRST }],
    }),
  );
  const twoClient = new ImapClientService(twoServer.transport);
  await twoClient.fetchBatch(EMAIL, APP_PASSWORD, null, {
    senderDomains: ["bca.co.id", "wallet.example"],
    limit: 10,
  });
  assert(
    twoServer.commands.includes(
      'A0003 UID SEARCH UID 1:* OR FROM "bca.co.id" FROM "wallet.example"',
    ),
    "two domains use one OR search",
  );

  const threeServer = new FakeServer(
    createScript({
      uidValidity: 7,
      uidNext: 12,
      messages: [{ uid: 5, rawEmail: RAW_SECOND }],
    }),
  );
  const threeClient = new ImapClientService(threeServer.transport);
  await threeClient.fetchBatch(
    EMAIL,
    APP_PASSWORD,
    { uidValidity: 7, lastUid: 2 },
    { senderDomains: ["a.example", "b.example", "c.example"], limit: 10 },
  );
  assert(
    threeServer.commands.includes(
      'A0003 UID SEARCH UID 3:* OR FROM "a.example" OR FROM "b.example" FROM "c.example"',
    ),
    "three domains use right-nested OR search with the existing cursor",
  );

  const fourServer = new FakeServer(
    createScript({
      uidValidity: 7,
      uidNext: 12,
      messages: [{ uid: 3, rawEmail: RAW_FIRST }],
    }),
  );
  const fourClient = new ImapClientService(fourServer.transport);
  await fourClient.fetchBatch(EMAIL, APP_PASSWORD, null, {
    senderDomains: ["a.example", "b.example", "c.example", "d.example"],
    limit: 10,
  });
  assert(
    fourServer.commands.includes(
      'A0003 UID SEARCH UID 1:* OR FROM "a.example" OR FROM "b.example" OR FROM "c.example" FROM "d.example"',
    ),
    "four domains preserve right-nested OR syntax",
  );
}

async function senderValidation(): Promise<void> {
  for (const limit of [0, 10]) {
    let connections = 0;
    const client = new ImapClientService(() => {
      connections += 1;
      throw new Error("Empty domains must fail before connecting");
    });
    await expectImapError(
      client.fetchBatch(EMAIL, APP_PASSWORD, null, {
        senderDomains: [],
        limit,
      }),
      "protocol_failed",
      `empty domains at limit ${limit}`,
    );
    assertEqual(connections, 0, `empty domains at limit ${limit} avoid I/O`);
  }

  let longConnections = 0;
  const longClient = new ImapClientService(() => {
    longConnections += 1;
    throw new Error("Oversized search must fail before connecting");
  });
  await expectImapError(
    longClient.fetchBatch(EMAIL, APP_PASSWORD, null, {
      senderDomains: ["a".repeat(1_001)],
      limit: 10,
    }),
    "protocol_failed",
    "oversized search command",
  );
  assertEqual(longConnections, 0, "oversized search avoids I/O");
}

async function main(): Promise<void> {
  const stages: [string, () => Promise<void>][] = [
    ["verifyCredentials", verifyCredentials],
    ["loginFailure", loginFailure],
    ["initialBatch", initialBatch],
    ["incrementalBatch", incrementalBatch],
    ["uidValidityChange", uidValidityChange],
    ["emptyBatches", emptyBatches],
    ["limitedBatch", limitedBatch],
    ["literalParsing", literalParsing],
    ["malformedResponses", malformedResponses],
    ["connectionFailures", connectionFailures],
    ["multipleSenderDomains", multipleSenderDomains],
    ["senderValidation", senderValidation],
    ["zeroLimit", zeroLimit],
  ];
  for (const [name, stage] of stages) {
    try {
      await stage();
    } catch (error) {
      console.error(`stage: ${name}`);
      throw error;
    }
  }
  console.log("imap client integration passed");
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack : error);
  process.exit(1);
});
