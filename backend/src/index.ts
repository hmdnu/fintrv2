import { createApp } from "./app";
import { createGmailService } from "./app.module";
import type { AppEnv } from "./types/app-env.types";
import { ImapClientService } from "./modules/gmail/services/imap-client.service";
import { connectImapSocket } from "./modules/gmail/services/imap-socket.service";

const imapClient = new ImapClientService(connectImapSocket);
const app = createApp({ imapClient });
const gmailService = createGmailService({ imapClient });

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
    ctx.waitUntil(gmailService.fetchAll(env));
  },
};
