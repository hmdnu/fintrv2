import { createApp } from "./app";
import {
  createGmailService,
  createIncomePostingService,
} from "./app.module";
import type { AppEnv } from "./types/app-env.types";
import { ImapClientService } from "./modules/gmail/engine/services/imap-client.service";
import { connectImapSocket } from "./modules/gmail/engine/services/imap-socket.service";
import { isApiRequest, serveFrontend } from "./libs/spa.lib";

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
    if (isApiRequest(request)) {
      return app.fetch(request, env, ctx);
    }
    return serveFrontend(request, env.ASSETS);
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
