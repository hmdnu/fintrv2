import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { AppToaster } from "@/components/shared/app-toaster";
import { ThemeProvider } from "@/components/shared/theme-provider";
import { Button } from "@/components/ui/button";
import CategoriesPage from "@/features/categories/components/categories-page";
import TransactionsPage from "@/features/transactions/components/transactions-page";
import { formatDate, formatTime, toLocalDateTime } from "@/lib/format";
import "./index.css";

declare global {
  interface Window {
    __searchHarnessRequests: string[];
    __searchHarnessErrors: string[];
  }
}

const USER = {
  id: "user-1",
  email: "search@example.com",
  timezone: "Asia/Jakarta",
};

const CATEGORIES = [
  {
    id: "cat-food",
    name: "Food",
    kind: "expense",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
  {
    id: "cat-salary",
    name: "Salary",
    kind: "income",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
];

const RULES = [
  {
    id: "rule-coffee",
    categoryId: "cat-food",
    merchant: "Coffee Shop",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
];

const TRANSACTIONS = [
  {
    id: "tx-coffee",
    categoryId: "cat-food",
    kind: "expense",
    amount: 250000,
    amountFormatted: "Rp 250.000",
    currency: "IDR",
    merchant: "Coffee Shop",
    postedAt: "2026-06-15T05:30:00.000Z",
    origin: "manual",
    createdAt: "2026-06-15T05:30:00.000Z",
    updatedAt: "2026-06-15T05:30:00.000Z",
  },
  {
    id: "tx-gmail",
    categoryId: "cat-food",
    kind: "expense",
    amount: 12000,
    amountFormatted: "Rp 12.000",
    currency: "IDR",
    merchant: "Gmail Vendor",
    postedAt: "2026-06-15T05:31:00.000Z",
    origin: "gmail",
    createdAt: "2026-06-15T05:31:00.000Z",
    updatedAt: "2026-06-15T05:31:00.000Z",
  },
  {
    id: "tx-salary",
    categoryId: "cat-salary",
    kind: "income",
    amount: 1500000,
    amountFormatted: "Rp 1.500.000",
    currency: "IDR",
    merchant: "Employer",
    postedAt: "2026-06-14T02:00:00.000Z",
    origin: "manual",
    createdAt: "2026-06-14T02:00:00.000Z",
    updatedAt: "2026-06-14T02:00:00.000Z",
  },
  {
    id: "tx-scheduled",
    categoryId: "cat-salary",
    kind: "income",
    amount: 500000,
    amountFormatted: "Rp 500.000",
    currency: "IDR",
    merchant: "Scheduled Client",
    postedAt: "2026-06-15T04:30:00.000Z",
    origin: "scheduled",
    createdAt: "2026-06-15T04:30:00.000Z",
    updatedAt: "2026-06-15T04:30:00.000Z",
  },
  {
    id: "tx-transfer",
    categoryId: null,
    kind: "transfer",
    amount: 90000,
    amountFormatted: "Rp 90.000",
    currency: "IDR",
    merchant: null,
    postedAt: "2026-06-15T05:32:00.000Z",
    origin: "gmail",
    createdAt: "2026-06-15T05:32:00.000Z",
    updatedAt: "2026-06-15T05:32:00.000Z",
  },
  {
    id: "tx-no-merchant",
    categoryId: null,
    kind: "expense",
    amount: 10000,
    amountFormatted: "Rp 10.000",
    currency: "IDR",
    merchant: null,
    postedAt: "2026-06-15T05:20:00.000Z",
    origin: "manual",
    createdAt: "2026-06-15T05:20:00.000Z",
    updatedAt: "2026-06-15T05:20:00.000Z",
  },
];

const CATEGORY_NAMES = new Map(
  CATEGORIES.map((category) => [category.id, category.name]),
);
const KIND_LABELS: Record<string, string> = {
  income: "Income",
  expense: "Expense",
  transfer: "Transfer",
};
const ORIGIN_LABELS: Record<string, string> = {
  manual: "Manual",
  gmail: "Gmail",
  scheduled: "Scheduled",
};

function matches(values: readonly string[], search: string): boolean {
  const needle = search.trim().toLowerCase();
  return (
    needle.length === 0 ||
    values.some((value) => value.toLowerCase().includes(needle))
  );
}

function envelope(data: unknown, message: string, status = 200): Response {
  return new Response(
    JSON.stringify({ code: status, message, data }),
    {
      status,
      headers: { "Content-Type": "application/json" },
    },
  );
}

window.__searchHarnessRequests = [];
window.__searchHarnessErrors = [];
window.addEventListener("error", (event) => {
  window.__searchHarnessErrors.push(event.message);
});
window.addEventListener("unhandledrejection", (event) => {
  window.__searchHarnessErrors.push(String(event.reason));
});
const originalConsoleError = console.error.bind(console);
console.error = (...args: unknown[]) => {
  window.__searchHarnessErrors.push(args.map(String).join(" "));
  originalConsoleError(...args);
};

window.fetch = async (input, init) => {
  const raw =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : input.url;
  const url = new URL(raw, window.location.origin);
  const method =
    init?.method ?? (input instanceof Request ? input.method : "GET");
  window.__searchHarnessRequests.push(`${method} ${url.pathname}${url.search}`);
  if (method !== "GET") {
    return envelope({ reason: "unsupported" }, "Unsupported", 400);
  }
  if (url.pathname === "/auth/me") {
    return envelope({ user: USER }, "Current user");
  }
  if (url.pathname === "/transactions") {
    const date = url.searchParams.get("date") ?? "";
    const search = url.searchParams.get("search") ?? "";
    const limit = Number(url.searchParams.get("limit") ?? 20);
    const offset = Number(url.searchParams.get("offset") ?? 0);
    const filtered = TRANSACTIONS.filter((transaction) => {
      if (
        date &&
        toLocalDateTime(transaction.postedAt, USER.timezone).slice(0, 10) !==
          date
      ) {
        return false;
      }
      const categoryName =
        transaction.categoryId === null
          ? null
          : CATEGORY_NAMES.get(transaction.categoryId);
      const sign =
        transaction.kind === "income"
          ? "+"
          : transaction.kind === "expense"
            ? "−"
            : "";
      return matches(
        [
          transaction.merchant ?? "No merchant",
          categoryName ?? "Uncategorized",
          KIND_LABELS[transaction.kind],
          ORIGIN_LABELS[transaction.origin],
          transaction.amountFormatted,
          `${sign}${transaction.amountFormatted}`,
          formatDate(transaction.postedAt, USER.timezone),
          formatTime(transaction.postedAt, USER.timezone),
        ],
        search,
      );
    });
    return envelope(
      {
        transactions: filtered.slice(offset, offset + limit),
        limit,
        offset,
      },
      "Transactions",
    );
  }
  const rulesMatch = url.pathname.match(
    /^\/categories\/([^/]+)\/merchant-rules$/,
  );
  if (rulesMatch) {
    return envelope(
      {
        merchantRules: RULES.filter(
          (rule) => rule.categoryId === rulesMatch[1],
        ),
      },
      "Merchant rules",
    );
  }
  if (url.pathname === "/categories") {
    const search = url.searchParams.get("search") ?? "";
    const filtered = CATEGORIES.filter((category) =>
      matches(
        [
          category.name,
          ...RULES.filter((rule) => rule.categoryId === category.id).map(
            (rule) => rule.merchant,
          ),
        ],
        search,
      ),
    );
    return envelope({ categories: filtered }, "Categories");
  }
  return envelope({ reason: "not_found" }, "Not found", 404);
};

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false } },
});

function Harness() {
  const [page, setPage] = useState<"transactions" | "categories">(
    "transactions",
  );
  return (
    <main className="mx-auto max-w-6xl space-y-4 p-4">
      <nav aria-label="Harness pages" className="flex gap-2">
        <Button
          type="button"
          variant={page === "transactions" ? "default" : "outline"}
          onClick={() => setPage("transactions")}
        >
          Transactions harness
        </Button>
        <Button
          type="button"
          variant={page === "categories" ? "default" : "outline"}
          onClick={() => setPage("categories")}
        >
          Categories harness
        </Button>
      </nav>
      {page === "transactions" ? <TransactionsPage /> : <CategoriesPage />}
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <ThemeProvider>
    <QueryClientProvider client={queryClient}>
      <Harness />
      <AppToaster />
    </QueryClientProvider>
  </ThemeProvider>,
);
