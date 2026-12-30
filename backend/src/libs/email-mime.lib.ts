import { normalizeWhitespace } from "./email.lib";

interface MimeHeaders {
  get(name: string): string | undefined;
}

interface ContentType {
  mediaType: string;
  boundary: string | null;
  charset: string | null;
}

const MAX_MIME_DEPTH = 10;

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  apos: "'",
  gt: ">",
  hellip: "\u2026",
  lt: "<",
  mdash: "\u2014",
  nbsp: "\u00a0",
  ndash: "\u2013",
  quot: '"',
};

class EmailMimeError extends Error {
  readonly name = "EmailMimeError";

  constructor() {
    super("Malformed MIME email");
  }
}

function decodeEntities(value: string): string {
  return value.replace(
    /&(?:#(\d+)|#x([0-9a-f]+)|([a-z][a-z0-9]+));/gi,
    (
      match: string,
      decimal: string | undefined,
      hex: string | undefined,
      name: string | undefined,
    ) => {
      if (decimal !== undefined) {
        const code = Number.parseInt(decimal, 10);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : match;
      }
      if (hex !== undefined) {
        const code = Number.parseInt(hex, 16);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : match;
      }
      if (name !== undefined) {
        return NAMED_ENTITIES[name.toLowerCase()] ?? match;
      }
      return match;
    },
  );
}

function parseHeaders(rawHeaders: string): MimeHeaders {
  const entries = new Map<string, string>();
  const lines = rawHeaders.split(/\r?\n/);
  let currentName: string | null = null;
  let currentValue: string[] = [];

  const flush = (): void => {
    if (currentName !== null) {
      entries.set(currentName, currentValue.join(" ").trim());
    }
    currentName = null;
    currentValue = [];
  };

  for (const line of lines) {
    if (/^[ \t]/.test(line)) {
      if (currentName !== null) {
        currentValue.push(line.trim());
      }
      continue;
    }
    flush();
    const separator = line.indexOf(":");
    if (separator <= 0) {
      continue;
    }
    currentName = line.slice(0, separator).trim().toLowerCase();
    currentValue = [line.slice(separator + 1).trim()];
  }
  flush();

  return { get: (name) => entries.get(name.toLowerCase()) };
}

function splitHeaderBody(text: string): { headers: MimeHeaders; body: string } {
  const match = /\r?\n\r?\n/.exec(text);
  if (match === null) {
    return { headers: parseHeaders(""), body: text };
  }
  return {
    headers: parseHeaders(text.slice(0, match.index)),
    body: text.slice(match.index + match[0].length),
  };
}

function parseContentType(value: string | undefined): ContentType {
  if (value === undefined || value.trim().length === 0) {
    return { mediaType: "text/html", boundary: null, charset: null };
  }
  const sections = value.split(";");
  const mediaType = sections[0]?.trim().toLowerCase() ?? "text/html";
  let boundary: string | null = null;
  let charset: string | null = null;
  for (const section of sections.slice(1)) {
    const separator = section.indexOf("=");
    if (separator <= 0) {
      continue;
    }
    const name = section.slice(0, separator).trim().toLowerCase();
    let parameter = section.slice(separator + 1).trim();
    if (parameter.startsWith('"') && parameter.endsWith('"')) {
      parameter = parameter.slice(1, -1).replace(/\\(.)/g, "$1");
    }
    if (name === "boundary") {
      boundary = parameter;
    } else if (name === "charset") {
      charset = parameter.toLowerCase();
    }
  }
  return { mediaType, boundary, charset };
}

function decodeQuotedPrintable(value: string): Uint8Array {
  const bytes: number[] = [];
  const encoder = new TextEncoder();
  let index = 0;
  while (index < value.length) {
    const char = value[index];
    if (char === "=") {
      if (value.startsWith("=\r\n", index)) {
        index += 3;
        continue;
      }
      if (value.startsWith("=\n", index)) {
        index += 2;
        continue;
      }
      const hex = value.slice(index + 1, index + 3);
      if (/^[0-9a-f]{2}$/i.test(hex)) {
        bytes.push(Number.parseInt(hex, 16));
        index += 3;
        continue;
      }
    }
    const codePoint = value.codePointAt(index) ?? 0;
    const character = String.fromCodePoint(codePoint);
    bytes.push(...encoder.encode(character));
    index += character.length;
  }
  return Uint8Array.from(bytes);
}

function base64Bytes(value: string): Uint8Array {
  const compact = value.replace(/\s+/g, "");
  const binary = atob(compact);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function decodeTransfer(
  body: string,
  encoding: string | undefined,
  charset: string | null,
): string {
  const normalized = (encoding ?? "7bit").trim().toLowerCase();
  const decoder =
    charset === "iso-8859-1" ||
    charset === "latin1" ||
    charset === "us-ascii"
      ? new TextDecoder("latin1")
      : new TextDecoder("utf-8");
  if (normalized === "quoted-printable") {
    return decoder.decode(decodeQuotedPrintable(body));
  }
  if (normalized === "base64") {
    return decoder.decode(base64Bytes(body));
  }
  return body;
}

function splitMultipart(body: string, boundary: string): string[] {
  const marker = `--${boundary}`;
  const parts: string[] = [];
  const lines = body.split(/\r?\n/);
  let current: string[] | null = null;

  for (const line of lines) {
    if (line.startsWith(marker)) {
      if (current !== null) {
        parts.push(current.join("\n"));
      }
      if (line.startsWith(`${marker}--`)) {
        current = null;
        break;
      }
      current = [];
      continue;
    }
    if (current !== null) {
      current.push(line);
    }
  }
  if (current !== null) {
    parts.push(current.join("\n"));
  }
  return parts.filter((part) => part.trim().length > 0);
}

function collectTextParts(
  text: string,
  charsetHint: string | null,
  depth: number,
  output: string[],
): void {
  if (depth > MAX_MIME_DEPTH) {
    throw new EmailMimeError();
  }
  const { headers, body } = splitHeaderBody(text);
  const contentType = parseContentType(headers.get("content-type"));
  const charset = contentType.charset ?? charsetHint;
  const decodedBody = decodeTransfer(
    body,
    headers.get("content-transfer-encoding"),
    charset,
  );

  if (contentType.mediaType.startsWith("multipart/")) {
    if (contentType.boundary === null) {
      throw new EmailMimeError();
    }
    for (const part of splitMultipart(decodedBody, contentType.boundary)) {
      collectTextParts(part, charset, depth + 1, output);
    }
    return;
  }

  if (
    contentType.mediaType === "text/html" ||
    contentType.mediaType === "text/plain"
  ) {
    output.push(decodedBody);
  }
}

function decodePdfTransfer(
  body: string,
  encoding: string | undefined,
): Uint8Array {
  const normalized = (encoding ?? "").trim().toLowerCase();
  if (normalized !== "base64" && normalized !== "quoted-printable") {
    throw new EmailMimeError();
  }
  try {
    return normalized === "base64"
      ? base64Bytes(body)
      : decodeQuotedPrintable(body);
  } catch {
    throw new EmailMimeError();
  }
}

function collectPdfAttachments(
  text: string,
  charsetHint: string | null,
  depth: number,
  output: Uint8Array[],
): void {
  if (depth > MAX_MIME_DEPTH) {
    throw new EmailMimeError();
  }
  const { headers, body } = splitHeaderBody(text);
  const contentType = parseContentType(headers.get("content-type"));
  const charset = contentType.charset ?? charsetHint;

  if (contentType.mediaType.startsWith("multipart/")) {
    if (contentType.boundary === null) {
      throw new EmailMimeError();
    }
    const decodedBody = decodeTransfer(
      body,
      headers.get("content-transfer-encoding"),
      charset,
    );
    for (const part of splitMultipart(decodedBody, contentType.boundary)) {
      collectPdfAttachments(part, charset, depth + 1, output);
    }
    return;
  }

  if (contentType.mediaType === "application/pdf") {
    output.push(
      decodePdfTransfer(body, headers.get("content-transfer-encoding")),
    );
  }
}

const BLOCK_TAG_PATTERN =
  /^(?:br|p|div|tr|li|ul|ol|h[1-6]|table|tbody|thead|tfoot|section|article|header|footer)$/i;

function htmlUnits(html: string): string[] {
  const units: string[] = [];
  let cell = "";
  let skipTag: string | null = null;

  const flushCell = (): void => {
    const decoded = decodeEntities(cell);
    for (const line of decoded.split(/\r?\n/)) {
      const unit = normalizeWhitespace(line);
      if (unit.length > 0) {
        units.push(unit);
      }
    }
    cell = "";
  };

  const tokens = /<!--[\s\S]*?-->|<[^>]*>|[^<]+/g;
  let match: RegExpExecArray | null;
  while ((match = tokens.exec(html)) !== null) {
    const token = match[0];
    if (token.startsWith("<!--")) {
      continue;
    }
    if (token.startsWith("<")) {
      const tagMatch = /^<\s*(\/?)\s*([a-z0-9]+)/i.exec(token);
      if (tagMatch === null) {
        continue;
      }
      const closing = tagMatch[1] === "/";
      const name = tagMatch[2].toLowerCase();
      if (skipTag !== null) {
        if (closing && name === skipTag) {
          skipTag = null;
        }
        continue;
      }
      if (!closing && (name === "script" || name === "style")) {
        skipTag = name;
        continue;
      }
      if (name === "td" || name === "th") {
        flushCell();
        continue;
      }
      if (BLOCK_TAG_PATTERN.test(name)) {
        cell += "\n";
      }
      continue;
    }
    cell += token;
  }
  flushCell();
  return units;
}

export function extractEmailText(rawEmail: string): {
  units: string[];
  dateHeader: string | null;
} {
  const { headers } = splitHeaderBody(rawEmail);
  const textParts: string[] = [];
  collectTextParts(rawEmail, null, 0, textParts);
  const units: string[] = [];
  for (const part of textParts) {
    units.push(...htmlUnits(part));
  }
  return { units, dateHeader: headers.get("date") ?? null };
}

export function extractEmailPdfAttachments(rawEmail: string): {
  dateHeader: string | null;
  attachments: Uint8Array[];
} {
  const { headers } = splitHeaderBody(rawEmail);
  const attachments: Uint8Array[] = [];
  collectPdfAttachments(rawEmail, null, 0, attachments);
  return { dateHeader: headers.get("date") ?? null, attachments };
}

export function extractSenderDomains(rawEmail: string): readonly string[] {
  const from = splitHeaderBody(rawEmail).headers.get("from");
  if (!from) {
    return [];
  }

  const domains = new Set<string>();
  for (const match of from.matchAll(
    /@([a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)/gi,
  )) {
    const domain = match[1]?.toLowerCase();
    if (domain) {
      domains.add(domain);
    }
  }
  return [...domains];
}
