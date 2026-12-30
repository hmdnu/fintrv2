import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { and, eq, isNull } from "drizzle-orm";
import { getPlatformProxy } from "wrangler";
import { nowIso } from "../../src/libs/time.lib";
import { normalizeMerchant } from "../../src/modules/categories/merchant-rule-matcher";
import type { AppEnv } from "../../src/types/app-env.types";
import { createDatabase, type Database } from "../client";
import { categories } from "../schema/categories.schema";
import { merchantRules } from "../schema/merchant-rules.schema";
import { users } from "../schema/users.schema";

const TARGET_EMAIL = "daniuyan71@gmail.com";
const CSV_URL = new URL(
  "../../../gmail-merchant-category-suggestions.csv",
  import.meta.url,
);
const DEFAULT_CONFIG_PATH = fileURLToPath(
  new URL("../../wrangler.jsonc", import.meta.url),
);
const REMOTE_CONFIG_PATH = fileURLToPath(
  new URL("./wrangler.remote.jsonc", import.meta.url),
);

type SeedRow = {
  readonly merchant: string;
  readonly category: string;
  readonly kind: "expense" | "transfer";
  readonly rowNumber: number;
};

type MerchantSeed = {
  readonly merchant: string;
  readonly normalizedMerchant: string;
  readonly category: string;
};

function parseCsv(input: string): string[][] {
  const source = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;

  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (quoted) {
      if (character === '"') {
        if (source[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += character;
      }
      continue;
    }
    if (character === '"' && field.length === 0) {
      quoted = true;
    } else if (character === ",") {
      row.push(field);
      field = "";
    } else if (character === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (character !== "\r") {
      field += character;
    }
  }

  if (quoted) {
    throw new Error("CSV contains an unclosed quoted field");
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((fields) => fields.some((value) => value.length > 0));
}

function readSeedRows(csv: string): SeedRow[] {
  const records = parseCsv(csv);
  const header = records[0];
  if (!header) {
    throw new Error("CSV header is missing");
  }

  const column = (name: string): number => {
    const index = header.indexOf(name);
    if (index < 0) {
      throw new Error(`CSV column is missing: ${name}`);
    }
    return index;
  };
  const merchantColumn = column("merchant");
  const categoryColumn = column("category");
  const kindColumn = column("kind");

  return records.slice(1).map((fields, index) => {
    const value = (columnIndex: number): string =>
      (fields[columnIndex] ?? "").trim();
    const kind = value(kindColumn);
    if (kind !== "expense" && kind !== "transfer") {
      throw new Error(`Unsupported CSV kind on row ${index + 2}`);
    }
    return {
      merchant: value(merchantColumn),
      category: value(categoryColumn),
      kind,
      rowNumber: index + 2,
    };
  });
}

function collectMerchantSeeds(rows: readonly SeedRow[]): {
  readonly rules: Map<string, MerchantSeed>;
  readonly transferRows: number;
  readonly blankExpenseRows: number;
} {
  const rules = new Map<string, MerchantSeed>();
  let transferRows = 0;
  let blankExpenseRows = 0;

  for (const row of rows) {
    if (row.kind === "transfer") {
      transferRows += 1;
      continue;
    }
    if (!row.category) {
      blankExpenseRows += 1;
      continue;
    }
    if (!row.merchant) {
      throw new Error(`Merchant is blank on CSV row ${row.rowNumber}`);
    }

    const normalizedMerchant = normalizeMerchant(row.merchant);
    const existing = rules.get(normalizedMerchant);
    if (existing && existing.category !== row.category) {
      throw new Error(
        `Conflicting categories for merchant on CSV row ${row.rowNumber}`,
      );
    }
    if (!existing) {
      rules.set(normalizedMerchant, {
        merchant: row.merchant,
        normalizedMerchant,
        category: row.category,
      });
    }
  }

  return { rules, transferRows, blankExpenseRows };
}

async function seedGmailCategories(
  db: Database,
  csv: string,
  targetEmail = TARGET_EMAIL,
): Promise<void> {
  const { rules, transferRows, blankExpenseRows } = collectMerchantSeeds(
    readSeedRows(csv),
  );
  const userRows = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, targetEmail))
    .limit(2);
  if (userRows.length !== 1) {
    throw new Error(
      `Expected one user for ${targetEmail}, found ${userRows.length}`,
    );
  }
  const userId = userRows[0].id;
  const now = nowIso();

  const categoryNames = [
    ...new Set([...rules.values()].map((rule) => rule.category)),
  ].sort((left, right) => left.localeCompare(right));
  const existingCategories = await db
    .select({
      id: categories.id,
      name: categories.name,
      kind: categories.kind,
    })
    .from(categories)
    .where(
      and(eq(categories.userId, userId), isNull(categories.deletedAt)),
    );
  const existingCategoryByName = new Map(
    existingCategories.map((category) => [category.name, category]),
  );
  for (const name of categoryNames) {
    const existing = existingCategoryByName.get(name);
    if (existing && existing.kind !== "expense") {
      throw new Error(`Category ${name} already exists as ${existing.kind}`);
    }
  }

  const categoryIdByName = new Map(
    existingCategories
      .filter((category) => category.kind === "expense")
      .map((category) => [category.name, category.id]),
  );
  const categoryValues: (typeof categories.$inferInsert)[] = categoryNames
    .filter((name) => !categoryIdByName.has(name))
    .map((name) => ({
      id: crypto.randomUUID(),
      userId,
      name,
      kind: "expense",
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    }));

  if (categoryValues.length > 0) {
    const [firstStatement, ...remainingStatements] = categoryValues.map(
      (value) => db.insert(categories).values(value).onConflictDoNothing(),
    );
    if (firstStatement) {
      await db.batch([firstStatement, ...remainingStatements]);
    }
  }

  const categoriesAfterInsert = await db
    .select({
      id: categories.id,
      name: categories.name,
      kind: categories.kind,
    })
    .from(categories)
    .where(
      and(eq(categories.userId, userId), isNull(categories.deletedAt)),
    );
  const categoryIdsAfterInsert = new Map(
    categoriesAfterInsert
      .filter((category) => category.kind === "expense")
      .map((category) => [category.name, category.id]),
  );
  for (const name of categoryNames) {
    if (!categoryIdsAfterInsert.has(name)) {
      throw new Error(`Category was not seeded: ${name}`);
    }
  }

  const existingRules = await db
    .select({ normalizedMerchant: merchantRules.normalizedMerchant })
    .from(merchantRules)
    .where(
      and(
        eq(merchantRules.userId, userId),
        isNull(merchantRules.deletedAt),
      ),
    );
  const existingMerchants = new Set(
    existingRules.map((rule) => normalizeMerchant(rule.normalizedMerchant)),
  );
  const ruleValues: (typeof merchantRules.$inferInsert)[] = [];
  for (const rule of rules.values()) {
    if (existingMerchants.has(rule.normalizedMerchant)) {
      continue;
    }
    const categoryId = categoryIdsAfterInsert.get(rule.category);
    if (!categoryId) {
      throw new Error(`Category ID is missing for ${rule.category}`);
    }
    ruleValues.push({
      id: crypto.randomUUID(),
      userId,
      categoryId,
      merchant: rule.merchant,
      normalizedMerchant: rule.normalizedMerchant,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });
  }

  if (ruleValues.length > 0) {
    const [firstStatement, ...remainingStatements] = ruleValues.map((value) =>
      db.insert(merchantRules).values(value).onConflictDoNothing(),
    );
    if (firstStatement) {
      await db.batch([firstStatement, ...remainingStatements]);
    }
  }

  console.log(
    `Drizzle seeder processed ${categoryNames.length} categories and ${rules.size} merchant rules for ${targetEmail}`,
  );
  console.log(
    `Skipped ${transferRows} transfer rows and ${blankExpenseRows} blank expense rows`,
  );
}

async function main(): Promise<void> {
  const remote = process.argv.includes("--remote");
  const persistPath = process.env.SEEDER_PERSIST_PATH;
  if (remote && persistPath) {
    throw new Error("SEEDER_PERSIST_PATH is local-only");
  }
  const configPath = remote
    ? REMOTE_CONFIG_PATH
    : (process.env.SEEDER_WRANGLER_CONFIG ?? DEFAULT_CONFIG_PATH);
  console.log(`Seeder target: ${remote ? "remote" : "local"} D1`);
  const proxy = await getPlatformProxy<AppEnv["Bindings"]>({
    configPath,
    persist: remote ? false : persistPath ? { path: persistPath } : true,
    remoteBindings: remote,
    envFiles: [],
  });
  try {
    const db = createDatabase(proxy.env.DB);
    const csv = readFileSync(CSV_URL, "utf8");
    await seedGmailCategories(db, csv);
  } finally {
    await proxy.dispose();
  }
}

await main();
