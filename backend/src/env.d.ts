import type { Bindings } from "./config";

declare global {
  namespace Cloudflare {
    interface Env extends Bindings {}
  }
}

export {};
