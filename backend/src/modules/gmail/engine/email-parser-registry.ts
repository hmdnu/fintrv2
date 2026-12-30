import { z } from "zod";
import { extractSenderDomains } from "../../../libs/email-mime.lib";
import type {
  AutomaticParserDispatch,
  EmailParserPlugin,
  ParserDispatch,
} from "./email-parser-plugin";

const canonicalUtcSchema = z.iso.datetime().refine((value) => {
  const epoch = Date.parse(value);
  return (
    Number.isFinite(epoch) && new Date(epoch).toISOString() === value
  );
}, "Expected canonical UTC ISO datetime");

const parsedEmailTransactionSchema = z.object({
  kind: z.enum(["income", "expense", "transfer"]),
  amount: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  currency: z.string().trim().regex(/^[A-Z]{3}$/),
  merchant: z.string().trim().min(1).max(500).nullable(),
  postedAt: canonicalUtcSchema,
  externalRef: z.string().trim().min(1).max(200),
  receivedAt: canonicalUtcSchema,
});

const parsedEmailBatchSchema = z
  .tuple([parsedEmailTransactionSchema])
  .rest(parsedEmailTransactionSchema)
  .refine((batch) => batch.length <= 64, {
    message: "Parser batch must not exceed 64 transactions",
  })
  .refine(
    (batch) =>
      new Set(batch.map((transaction) => transaction.externalRef)).size ===
      batch.length,
    { message: "Parser batch external references must be unique" },
  );

const PLUGIN_ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;
const SENDER_DOMAIN_PATTERN = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/;

type FailedDispatch = Extract<ParserDispatch, { status: "failed" }>;

export class EmailParserRegistryError extends Error {
  readonly name = "EmailParserRegistryError";
}

export class EmailParserRegistry {
  readonly senderDomains: readonly string[];
  readonly plugins: readonly EmailParserPlugin[];
  private readonly pluginById: ReadonlyMap<string, EmailParserPlugin>;

  constructor(plugins: readonly EmailParserPlugin[]) {
    this.plugins = [...plugins];
    if (plugins.length === 0) {
      throw new EmailParserRegistryError("At least one parser plugin is required");
    }

    const pluginById = new Map<string, EmailParserPlugin>();
    const senderDomains: string[] = [];
    const seenSenderDomains = new Set<string>();

    for (const plugin of plugins) {
      if (!PLUGIN_ID_PATTERN.test(plugin.id)) {
        throw new EmailParserRegistryError(`Invalid parser ID: ${plugin.id}`);
      }
      if (pluginById.has(plugin.id)) {
        throw new EmailParserRegistryError(`Duplicate parser ID: ${plugin.id}`);
      }
      if (typeof plugin.version !== "string" || !plugin.version.trim()) {
        throw new EmailParserRegistryError(
          `Parser version is required for ${plugin.id}`,
        );
      }
      if (typeof plugin.parse !== "function") {
        throw new EmailParserRegistryError(
          `Parser parse function is required for ${plugin.id}`,
        );
      }
      if (!Array.isArray(plugin.senderDomains) || plugin.senderDomains.length === 0) {
        throw new EmailParserRegistryError(
          `Sender domains are required for ${plugin.id}`,
        );
      }

      const pluginDomains = new Set<string>();
      for (const domain of plugin.senderDomains) {
        if (
          typeof domain !== "string" ||
          !SENDER_DOMAIN_PATTERN.test(domain) ||
          domain.includes("..")
        ) {
          throw new EmailParserRegistryError(
            `Invalid sender domain for ${plugin.id}: ${domain}`,
          );
        }
        if (pluginDomains.has(domain)) {
          throw new EmailParserRegistryError(
            `Duplicate sender domain for ${plugin.id}: ${domain}`,
          );
        }
        pluginDomains.add(domain);
        if (!seenSenderDomains.has(domain)) {
          seenSenderDomains.add(domain);
          senderDomains.push(domain);
        }
      }
      pluginById.set(plugin.id, plugin);
    }

    this.pluginById = pluginById;
    this.senderDomains = senderDomains;
  }

  get(pluginId: string): EmailParserPlugin | undefined {
    return this.pluginById.get(pluginId);
  }

  async parse(rawEmail: string): Promise<AutomaticParserDispatch> {
    const senderDomains = new Set(extractSenderDomains(rawEmail));
    const candidates = this.plugins.filter((plugin) =>
      plugin.senderDomains.some((domain) => senderDomains.has(domain)),
    );
    if (candidates.length === 0) {
      return { status: "ignored" };
    }

    let firstFailure: FailedDispatch | null = null;
    for (const plugin of candidates) {
      const result = await this.parseWithPlugin(plugin, rawEmail);
      if (result.status === "parsed") {
        return result;
      }
      if (result.status === "failed" && firstFailure === null) {
        firstFailure = result;
      }
    }
    return firstFailure ?? { status: "ignored" };
  }

  async parseOwned(
    pluginId: string,
    rawEmail: string,
  ): Promise<ParserDispatch> {
    const plugin = this.get(pluginId);
    if (!plugin) {
      return { status: "unregistered" };
    }
    return await this.parseWithPlugin(plugin, rawEmail);
  }

  parseFailedReason(plugin: EmailParserPlugin): string {
    return `${plugin.id}_email_parse_failed`;
  }

  notTransactionReason(plugin: EmailParserPlugin): string {
    return `${plugin.id}_email_not_transaction`;
  }

  private async parseWithPlugin(
    plugin: EmailParserPlugin,
    rawEmail: string,
  ): Promise<ParserDispatch> {
    try {
      const candidate: unknown = await plugin.parse(rawEmail);
      if (candidate === null) {
        return { status: "ignored" };
      }
      const parsed = parsedEmailBatchSchema.safeParse(candidate);
      if (!parsed.success) {
        return { status: "failed", plugin, error: parsed.error };
      }
      return {
        status: "parsed",
        plugin,
        transactions: parsed.data,
      };
    } catch (error) {
      return { status: "failed", plugin, error };
    }
  }
}
