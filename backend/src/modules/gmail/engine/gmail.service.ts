import { createDatabase } from "../../../../database/client";
import type { AuthBindings } from "../../../types/app-env.types";
import type { GmailCredentialsInput } from "../gmail.dto";
import type { EmailParserRegistry } from "./email-parser-registry";
import { GmailAccountService } from "./services/gmail-account.service";
import { GmailCredentialService } from "./services/gmail-credential.service";
import { GmailFetchLockService } from "./services/gmail-fetch-lock.service";
import { GmailFetchService } from "./services/gmail-fetch.service";
import { GmailIngestionService } from "./services/gmail-ingestion.service";
import { GmailRawEventService } from "./services/gmail-raw-event.service";
import { GmailTransactionSyncService } from "./services/gmail-transaction-sync.service";
import type {
  GmailAccount,
  GmailFetchSummary,
} from "./services/gmail-shared";
import type { ImapClient } from "./services/imap-client.service";

export class GmailService {
  private readonly accounts: GmailAccountService;
  private readonly rawEvents: GmailRawEventService;
  private readonly fetch: GmailFetchService;

  constructor(
    createDb: typeof createDatabase,
    imap: ImapClient,
    fetchLock: GmailFetchLockService,
    parsers: EmailParserRegistry,
  ) {
    const credentials = new GmailCredentialService(imap);
    this.accounts = new GmailAccountService(createDb, credentials);
    this.rawEvents = new GmailRawEventService(createDb);
    const transactionSync = new GmailTransactionSyncService(createDb);
    const ingestion = new GmailIngestionService(
      createDb,
      parsers,
      this.rawEvents,
      transactionSync,
    );
    this.fetch = new GmailFetchService(
      createDb,
      imap,
      fetchLock,
      parsers,
      credentials,
      ingestion,
    );
  }

  async connect(
    bindings: AuthBindings,
    userId: string,
    input: GmailCredentialsInput,
  ): Promise<GmailAccount> {
    return this.accounts.connect(bindings, userId, input);
  }

  async reconnect(
    bindings: AuthBindings,
    userId: string,
    accountId: string,
    input: GmailCredentialsInput,
  ): Promise<GmailAccount> {
    return this.accounts.reconnect(bindings, userId, accountId, input);
  }

  async list(bindings: AuthBindings, userId: string): Promise<GmailAccount[]> {
    return this.accounts.list(bindings, userId);
  }

  async findOne(
    bindings: AuthBindings,
    userId: string,
    accountId: string,
  ): Promise<GmailAccount | null> {
    return this.accounts.findOne(bindings, userId, accountId);
  }

  async disconnect(
    bindings: AuthBindings,
    userId: string,
    accountId: string,
  ): Promise<void> {
    return this.accounts.disconnect(bindings, userId, accountId);
  }

  async purgeExpiredRawEmails(
    bindings: AuthBindings,
    nowEpochMs = Date.now(),
  ): Promise<void> {
    return this.rawEvents.purgeExpiredRawEmails(bindings, nowEpochMs);
  }

  async fetchAll(bindings: AuthBindings): Promise<GmailFetchSummary> {
    return this.fetch.fetchAll(bindings);
  }
}
