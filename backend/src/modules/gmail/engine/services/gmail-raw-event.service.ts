import { and, eq, isNotNull, lt } from "drizzle-orm";
import { createDatabase } from "../../../../../database/client";
import { rawEvents } from "../../../../../database/schema/raw-events.schema";
import { encryptSecret } from "../../../../libs/encryption.lib";
import { isoFromEpoch, nowIso } from "../../../../libs/time.lib";
import type { AuthBindings } from "../../../../types/app-env.types";
import type { EmailParserPlugin } from "../email-parser-plugin";
import type {
  InsertRawEventParams,
  StoredRawEvent,
} from "./gmail-shared";

const RAW_EMAIL_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

export class GmailRawEventService {
  constructor(private readonly createDb: typeof createDatabase) {}

  private db(bindings: AuthBindings) {
    return this.createDb(bindings.DB);
  }

  async purgeExpiredRawEmails(
    bindings: AuthBindings,
    nowEpochMs = Date.now(),
  ): Promise<void> {
    const cutoff = isoFromEpoch(nowEpochMs - RAW_EMAIL_RETENTION_MS);
    await this.db(bindings)
      .update(rawEvents)
      .set({
        rawEmail: null,
        rawEmailPurgedAt: isoFromEpoch(nowEpochMs),
      })
      .where(
        and(
          isNotNull(rawEvents.rawEmail),
          lt(rawEvents.createdAt, cutoff),
        ),
      );
  }

  async insertRawEvent(
    bindings: AuthBindings,
    params: InsertRawEventParams,
  ): Promise<StoredRawEvent> {
    const id = crypto.randomUUID();
    const encrypted = await encryptSecret(
      params.rawEmail,
      bindings.GMAIL_TOKEN_ENCRYPTION_KEY,
      `gmail-raw-event:${id}`,
    );
    const status = params.errorReason === null ? "received" : "failed";

    await this.db(bindings)
      .insert(rawEvents)
      .values({
        id,
        userId: params.userId,
        source: params.source,
        externalId: params.externalId,
        receivedAt: params.receivedAt,
        rawEmail: encrypted,
        rawEmailPurgedAt: null,
        status,
        parserId: params.plugin.id,
        parserVersion: params.parserVersion,
        errorReason: params.errorReason,
        processedAt: null,
        createdAt: nowIso(),
      });

    return { id };
  }

  async markFailed(
    bindings: AuthBindings,
    rawEventId: string,
    plugin: EmailParserPlugin,
    errorReason: string,
  ): Promise<void> {
    await this.db(bindings)
      .update(rawEvents)
      .set({
        status: "failed",
        parserVersion: plugin.version,
        errorReason,
        processedAt: null,
      })
      .where(
        and(
          eq(rawEvents.id, rawEventId),
          eq(rawEvents.parserId, plugin.id),
        ),
      );
  }
}
