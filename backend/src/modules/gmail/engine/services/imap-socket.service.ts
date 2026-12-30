import { connect } from "cloudflare:sockets";
import type { ImapSocket } from "./imap-client.service";

const IMAP_HOST = "imap.gmail.com";
const IMAP_PORT = 993;

export async function connectImapSocket(): Promise<ImapSocket> {
  const socket = connect(
    { hostname: IMAP_HOST, port: IMAP_PORT },
    { secureTransport: "on", allowHalfOpen: false },
  );
  return {
    readable: socket.readable as ReadableStream<Uint8Array>,
    writable: socket.writable as WritableStream<Uint8Array>,
    close: async () => {
      socket.close();
    },
  };
}
