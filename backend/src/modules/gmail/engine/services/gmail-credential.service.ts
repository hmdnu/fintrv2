import {
  decryptSecret,
  encryptSecret,
} from "../../../../libs/encryption.lib";
import type { AuthBindings } from "../../../../types/app-env.types";
import type { ImapClient } from "./imap-client.service";
import {
  throwEncryptionError,
  throwImapError,
} from "./gmail-shared";

export class GmailCredentialService {
  constructor(private readonly imap: ImapClient) {}

  async verifyCredentials(
    email: string,
    appPassword: string,
  ): Promise<void> {
    try {
      await this.imap.verifyCredentials(email, appPassword);
    } catch (error) {
      throwImapError(error);
    }
  }

  async encryptAppPassword(
    bindings: AuthBindings,
    accountId: string,
    appPassword: string,
  ): Promise<string> {
    try {
      return await encryptSecret(
        appPassword,
        bindings.GMAIL_TOKEN_ENCRYPTION_KEY,
        `gmail-account:${accountId}`,
      );
    } catch (error) {
      throwEncryptionError(error);
    }
  }

  async decryptAppPassword(
    bindings: AuthBindings,
    accountId: string,
    ciphertext: string,
  ): Promise<string> {
    try {
      return await decryptSecret(
        ciphertext,
        bindings.GMAIL_TOKEN_ENCRYPTION_KEY,
        `gmail-account:${accountId}`,
      );
    } catch (error) {
      throwEncryptionError(error);
    }
  }
}
