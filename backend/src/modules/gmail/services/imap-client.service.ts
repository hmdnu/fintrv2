const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8");
const MAX_SEARCH_COMMAND_LENGTH = 1_000;

function searchCommand(range: string, senderDomains: readonly string[]): string {
  if (senderDomains.length === 0) {
    throw new ImapError("protocol_failed");
  }
  const expression = senderDomains
    .map((domain) => `FROM ${quote(domain)}`)
    .reduceRight((rest, part) => (rest ? `OR ${part} ${rest}` : part), "");
  const command = `UID SEARCH UID ${range} ${expression}`;
  if (command.length > MAX_SEARCH_COMMAND_LENGTH) {
    throw new ImapError("protocol_failed");
  }
  return command;
}

export type ImapCursor = {
  uidValidity: number;
  lastUid: number;
};

export type ImapMessage = {
  uid: number;
  rawEmail: string;
};

export type ImapFetchBatch = {
  uidValidity: number;
  uidNext: number;
  scannedThroughUid: number;
  messages: ImapMessage[];
};

export type ImapFetchOptions = {
  senderDomains: readonly string[];
  limit: number;
};

export interface ImapClient {
  verifyCredentials(email: string, appPassword: string): Promise<void>;
  fetchBatch(
    email: string,
    appPassword: string,
    cursor: ImapCursor | null,
    options: ImapFetchOptions,
  ): Promise<ImapFetchBatch>;
}

export type ImapErrorCode =
  | "authentication_failed"
  | "connection_failed"
  | "protocol_failed";

export class ImapError extends Error {
  readonly name = "ImapError";

  constructor(readonly code: ImapErrorCode) {
    super(code);
  }
}

export interface ImapSocket {
  readonly readable: ReadableStream<Uint8Array>;
  readonly writable: WritableStream<Uint8Array>;
  close(): Promise<void>;
}

export type ImapTransport = () => ImapSocket | Promise<ImapSocket>;

export class ImapClientService implements ImapClient {
  constructor(private readonly transport: ImapTransport) {}

  async verifyCredentials(email: string, appPassword: string): Promise<void> {
    const connection = await this.connect();
    try {
      await connection.login(email, appPassword);
      await connection.logout();
    } finally {
      await connection.close();
    }
  }

  async fetchBatch(
    email: string,
    appPassword: string,
    cursor: ImapCursor | null,
    options: ImapFetchOptions,
  ): Promise<ImapFetchBatch> {
    const rangePreview =
      cursor === null ? "1:*" : `${Math.max(1, cursor.lastUid + 1)}:*`;
    searchCommand(rangePreview, options.senderDomains);
    const limit = Math.max(0, Math.floor(options.limit));
    const connection = await this.connect();
    try {
      await connection.login(email, appPassword);
      const mailbox = await connection.examineInbox();
      const incremental =
        cursor !== null && cursor.uidValidity === mailbox.uidValidity;
      const range = incremental
        ? `${Math.max(1, cursor.lastUid + 1)}:*`
        : "1:*";
      const candidates =
        limit > 0
          ? await connection.searchUids(range, options.senderDomains, limit)
          : [];
      const fetched =
        candidates.length > 0
          ? await connection.fetchMessages(candidates)
          : new Map<number, string>();
      const messages: ImapMessage[] = [];
      for (const uid of candidates) {
        const rawEmail = fetched.get(uid);
        if (rawEmail === undefined) {
          throw new ImapError("protocol_failed");
        }
        messages.push({ uid, rawEmail });
      }
      await connection.logout();
      const last = messages[messages.length - 1];
      return {
        uidValidity: mailbox.uidValidity,
        uidNext: mailbox.uidNext,
        scannedThroughUid: last ? last.uid : mailbox.uidNext - 1,
        messages,
      };
    } finally {
      await connection.close();
    }
  }

  private async connect(): Promise<ImapConnection> {
    let socket: ImapSocket;
    try {
      socket = await this.transport();
    } catch (error) {
      throw toImapError(error, "connection_failed");
    }
    try {
      const connection = new ImapConnection(socket);
      await connection.greet();
      return connection;
    } catch (error) {
      await closeSocket(socket);
      throw toImapError(error, "connection_failed");
    }
  }
}

type CommandResult = {
  status: string;
  untagged: string[];
};

type FetchResponse = {
  text: string;
  literals: string[];
};

class ImapConnection {
  private readonly reader: ImapByteReader;
  private readonly writer: WritableStreamDefaultWriter<Uint8Array>;
  private nextTag = 1;

  constructor(private readonly socket: ImapSocket) {
    this.reader = new ImapByteReader(socket.readable);
    this.writer = socket.writable.getWriter();
  }

  async greet(): Promise<void> {
    const line = await this.line();
    if (/^\* (OK|PREAUTH)\b/i.test(line)) {
      return;
    }
    if (/^\* BYE\b/i.test(line)) {
      throw new ImapError("connection_failed");
    }
    throw new ImapError("protocol_failed");
  }

  async login(email: string, appPassword: string): Promise<void> {
    const result = await this.run(
      `LOGIN ${quote(email, "authentication_failed")} ${quote(appPassword, "authentication_failed")}`,
    );
    if (result.status !== "OK") {
      throw new ImapError("authentication_failed");
    }
  }

  async examineInbox(): Promise<{ uidValidity: number; uidNext: number }> {
    const result = await this.run("EXAMINE INBOX");
    if (result.status !== "OK") {
      throw new ImapError("protocol_failed");
    }
    const untagged = result.untagged.join("\n");
    const uidValidity = /\[UIDVALIDITY (\d+)\]/i.exec(untagged);
    const uidNext = /\[UIDNEXT (\d+)\]/i.exec(untagged);
    if (uidValidity === null || uidNext === null) {
      throw new ImapError("protocol_failed");
    }
    return {
      uidValidity: Number(uidValidity[1]),
      uidNext: Number(uidNext[1]),
    };
  }

  async searchUids(
    range: string,
    senderDomains: readonly string[],
    limit: number,
  ): Promise<number[]> {
    const result = await this.run(searchCommand(range, senderDomains));
    if (result.status !== "OK") {
      throw new ImapError("protocol_failed");
    }
    const uids = new Set<number>();
    for (const line of result.untagged) {
      if (!/^\* SEARCH\b/i.test(line)) {
        continue;
      }
      for (const token of line.slice("* SEARCH".length).trim().split(/\s+/)) {
        if (token === "") {
          continue;
        }
        if (!/^\d+$/.test(token)) {
          throw new ImapError("protocol_failed");
        }
        uids.add(Number(token));
      }
    }
    return [...uids].sort((left, right) => left - right).slice(0, limit);
  }

  async fetchMessages(uids: number[]): Promise<Map<number, string>> {
    const messages = new Map<number, string>();
    let malformed = false;
    const result = await this.run(
      `UID FETCH ${uids.join(",")} (BODY.PEEK[])`,
      (response) => {
        const uid = /\bUID (\d+)\b/.exec(response.text);
        if (uid === null || response.literals.length === 0) {
          malformed = true;
          return;
        }
        messages.set(Number(uid[1]), response.literals[0]);
      },
    );
    if (result.status !== "OK" || malformed) {
      throw new ImapError("protocol_failed");
    }
    return messages;
  }

  async logout(): Promise<void> {
    try {
      await this.run("LOGOUT");
    } catch {
      // The server may end the session before acknowledging LOGOUT.
    }
  }

  async close(): Promise<void> {
    await closeSocket(this.socket);
  }

  private async run(
    command: string,
    onFetch?: (response: FetchResponse) => void,
  ): Promise<CommandResult> {
    const tag = `A${String(this.nextTag).padStart(4, "0")}`;
    this.nextTag += 1;
    await this.write(`${tag} ${command}`);
    const untagged: string[] = [];
    for (;;) {
      const line = await this.line();
      if (line.startsWith(`${tag} `)) {
        return {
          status: (line.split(" ")[1] ?? "").toUpperCase(),
          untagged,
        };
      }
      if (/^\* BYE\b/i.test(line)) {
        throw new ImapError("connection_failed");
      }
      if (/^\* \d+ FETCH \(/i.test(line)) {
        if (onFetch) {
          onFetch(await this.readFetch(line));
        } else {
          await this.readFetch(line);
        }
        continue;
      }
      if (line.startsWith("* ")) {
        untagged.push(line);
        continue;
      }
      if (line === "") {
        continue;
      }
      throw new ImapError("protocol_failed");
    }
  }

  private async readFetch(firstLine: string): Promise<FetchResponse> {
    let text = firstLine;
    let line = firstLine;
    const literals: string[] = [];
    for (;;) {
      const marker = /\{(\d+)\}$/.exec(line);
      if (marker !== null) {
        literals.push(await this.readLiteral(Number(marker[1])));
        line = await this.line();
        text += `\n${line}`;
        continue;
      }
      if (line.trimEnd().endsWith(")")) {
        return { text, literals };
      }
      line = await this.line();
      text += `\n${line}`;
    }
  }

  private async readLiteral(length: number): Promise<string> {
    try {
      return await this.reader.readLiteral(length);
    } catch (error) {
      throw toImapError(error, "connection_failed");
    }
  }

  private async line(): Promise<string> {
    try {
      return await this.reader.readLine();
    } catch (error) {
      throw toImapError(error, "connection_failed");
    }
  }

  private async write(line: string): Promise<void> {
    try {
      await this.writer.write(encoder.encode(`${line}\r\n`));
    } catch (error) {
      throw toImapError(error, "connection_failed");
    }
  }
}

interface ImapChunkReader {
  read(): Promise<{ done: boolean; value?: Uint8Array }>;
}

class ImapByteReader {
  private readonly stream: ImapChunkReader;
  private pending: Uint8Array = new Uint8Array(0);

  constructor(readable: ReadableStream<Uint8Array>) {
    this.stream = readable.getReader();
  }

  async readLine(): Promise<string> {
    for (;;) {
      const index = this.pending.indexOf(0x0a);
      if (index >= 0) {
        const line = decoder.decode(this.pending.subarray(0, index));
        this.pending = this.pending.subarray(index + 1);
        return line.endsWith("\r") ? line.slice(0, -1) : line;
      }
      await this.fill();
    }
  }

  async readLiteral(length: number): Promise<string> {
    if (length === 0) {
      return "";
    }
    while (this.pending.length < length) {
      await this.fill();
    }
    const literal = decoder.decode(this.pending.subarray(0, length));
    this.pending = this.pending.subarray(length);
    return literal;
  }

  private async fill(): Promise<void> {
    const { value, done } = await this.stream.read();
    if (done || value === undefined) {
      throw new ImapError("connection_failed");
    }
    if (this.pending.length === 0) {
      this.pending = value;
      return;
    }
    const merged = new Uint8Array(this.pending.length + value.length);
    merged.set(this.pending);
    merged.set(value, this.pending.length);
    this.pending = merged;
  }
}

function quote(value: string, code: ImapErrorCode = "protocol_failed"): string {
  if (/[\r\n\0]/.test(value)) {
    throw new ImapError(code);
  }
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function toImapError(error: unknown, fallback: ImapErrorCode): ImapError {
  return error instanceof ImapError ? error : new ImapError(fallback);
}

async function closeSocket(socket: ImapSocket): Promise<void> {
  try {
    await socket.close();
  } catch {
    // Closing an already-closed socket is not an error here.
  }
}
