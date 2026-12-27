import { createApp } from "./app";
import {
  createGmailService,
  createIncomePostingService,
} from "./app.module";
import type { AppEnv } from "./types/app-env.types";
import { ImapClientService } from "./modules/gmail/services/imap-client.service";
import { connectImapSocket } from "./modules/gmail/services/imap-socket.service";

const imapClient = new ImapClientService(connectImapSocket);
const app = createApp({ imapClient });
const gmailService = createGmailService({ imapClient });
const incomePostingService = createIncomePostingService({ imapClient });

export default {
  async fetch(
    request: Request,
    env: AppEnv["Bindings"],
    ctx: ExecutionContext,
  ): Promise<Response> {
    return app.fetch(request, env, ctx);
  },
  scheduled(
    _controller: ScheduledController,
    env: AppEnv["Bindings"],
    ctx: ExecutionContext,
  ): void {
    ctx.waitUntil(
      Promise.all([
        gmailService.fetchAll(env),
        gmailService.purgeExpiredRawEmails(env),
        incomePostingService.postDue(env),
      ]),
    );
  },
};
