import type { ImapClient } from "../src/modules/gmail/engine/services/imap-client.service";

export const unusedImapClient: ImapClient = {
  async verifyCredentials(): Promise<void> {
    throw new Error("Unexpected IMAP verification in this test");
  },
  async fetchBatch(): Promise<never> {
    throw new Error("Unexpected IMAP fetch in this test");
  },
};
