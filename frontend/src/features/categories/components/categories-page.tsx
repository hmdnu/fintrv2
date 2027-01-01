import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { Plus, Tags } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { PageHeader } from "@/components/shared/page-header";
import { RowActions } from "@/components/shared/row-actions";
import { WidgetError } from "@/components/shared/widget-error";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { useMediaQuery } from "@/hooks/use-media-query";
import { ApiError } from "@/lib/api-client";
import {
  categoriesQueryOptions,
  deleteCategory,
  merchantRulesQueryOptions,
  type Category,
} from "../api";
import { CategoryForm } from "./category-form";
import { MerchantRulesDialog } from "./merchant-rules-dialog";

const INVALIDATION_KEYS: readonly (readonly string[])[] = [
  ["categories"],
  ["transactions"],
  ["reports"],
  ["income-schedules"],
];

const COLLAPSED_RULE_LIMIT = 3;

type CategoryRowProps = {
  category: Category;
  isDesktop: boolean;
  onEdit: (category: Category) => void;
  onDelete: (category: Category) => void;
  onManageRules: (category: Category) => void;
};

function CategoryRow({
  category,
  isDesktop,
  onEdit,
  onDelete,
  onManageRules,
}: CategoryRowProps) {
  const rulesQuery = useQuery(
    merchantRulesQueryOptions(category.id, category.kind === "expense"),
  );
  const [expanded, setExpanded] = useState(false);
  const rulesListId = `category-rules-${category.id}`;
  const kindLabel = category.kind === "income" ? "Income" : "Expense";

  const rules = rulesQuery.data ?? [];
  const ruleCount = rulesQuery.data === undefined ? null : rules.length;
  const manageLabel =
    ruleCount === 0
      ? "Add rules"
      : ruleCount === null
        ? "Manage rules"
        : `Manage rules (${ruleCount})`;

  const manageRulesButton =
    category.kind === "expense" ? (
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="h-11 px-2 md:h-8"
        aria-label={`${manageLabel} for ${category.name}`}
        onClick={() => {
          onManageRules(category);
        }}
      >
        {manageLabel}
      </Button>
    ) : null;

  const actions = (
    <RowActions
      editLabel={`Edit ${category.name}`}
      onEdit={() => {
        onEdit(category);
      }}
      deleteLabel={`Delete ${category.name}`}
      onDelete={() => {
        onDelete(category);
      }}
      leading={manageRulesButton}
    />
  );

  if (!isDesktop) {
    const rulesSummary =
      category.kind === "income"
        ? "N/A"
        : rulesQuery.isPending
          ? "Loading rules..."
          : rulesQuery.isError
            ? "Unable to load rules"
            : rules.length === 0
              ? "No rules"
              : rules.length === 1
                ? "1 rule"
                : `${rules.length} rules`;

    return (
      <li className="rounded-lg border p-4">
        <div className="flex flex-col items-start gap-1">
          <span className="font-medium">{category.name}</span>
          <Badge variant="outline">{kindLabel}</Badge>
          <span
            role={
              category.kind === "expense" && rulesQuery.isPending
                ? "status"
                : undefined
            }
            className={
              category.kind === "expense" && rulesQuery.isError
                ? "text-sm text-negative"
                : "text-sm text-muted-foreground"
            }
          >
            {rulesSummary}
          </span>
        </div>
        <div className="mt-3 flex justify-end">{actions}</div>
      </li>
    );
  }

  let rulesCell;
  if (category.kind === "income") {
    rulesCell = <span className="text-muted-foreground">N/A</span>;
  } else if (rulesQuery.isPending) {
    rulesCell = (
      <span role="status" className="text-sm text-muted-foreground">
        Loading rules...
      </span>
    );
  } else if (rulesQuery.isError) {
    rulesCell = <span className="text-sm text-negative">Unable to load rules</span>;
  } else if (rules.length === 0) {
    rulesCell = <span className="text-sm text-muted-foreground">No rules</span>;
  } else {
    const hasOverflow = rules.length > COLLAPSED_RULE_LIMIT;
    const visibleRules =
      hasOverflow && !expanded ? rules.slice(0, COLLAPSED_RULE_LIMIT) : rules;
    const remainingRules = rules.length - COLLAPSED_RULE_LIMIT;
    rulesCell = (
      <div className="flex max-w-[340px] flex-col items-start gap-1">
        <ul
          id={rulesListId}
          className="flex flex-wrap gap-1"
          aria-label={`Rules for ${category.name}`}
        >
          {visibleRules.map((rule) => (
            <li key={rule.id}>
              <Badge
                variant="secondary"
                className="max-w-56 truncate"
                title={rule.merchant}
              >
                {rule.merchant}
              </Badge>
            </li>
          ))}
        </ul>
        {hasOverflow ? (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="h-8 px-2 text-xs text-muted-foreground md:h-6"
            aria-expanded={expanded}
            aria-controls={rulesListId}
            aria-label={
              expanded
                ? `Collapse rules for ${category.name}`
                : `Show ${remainingRules} more rules for ${category.name}`
            }
            onClick={() => setExpanded((current) => !current)}
          >
            {expanded ? "Show less" : `+${remainingRules} more`}
          </Button>
        ) : null}
      </div>
    );
  }

  return (
    <tr className="border-b last:border-0">
      <td className="max-w-[280px] truncate py-3 pr-3 font-medium">
        {category.name}
      </td>
      <td className="py-3 pr-3 whitespace-nowrap">
        <Badge variant="outline">{kindLabel}</Badge>
      </td>
      <td className="max-w-[360px] py-3 pr-3">{rulesCell}</td>
      <td className="py-3 pl-3">{actions}</td>
    </tr>
  );
}

function CategoriesPage() {
  const isDesktop = useMediaQuery("(min-width: 768px)");
  const queryClient = useQueryClient();
  const { search: searchParam } = useSearch({
    from: "/authenticated/categories",
  });
  const navigate = useNavigate();
  const normalizedSearch = (searchParam ?? "").trim().slice(0, 100);
  const [searchInput, setSearchInput] = useState(searchParam ?? "");
  const pendingSearch = searchInput.trim().slice(0, 100);
  const searchPending = pendingSearch !== normalizedSearch;
  const categoriesQuery = useQuery({
    ...categoriesQueryOptions(normalizedSearch),
    placeholderData: keepPreviousData,
  });
  const lastRowsRef = useRef<readonly Category[] | undefined>(undefined);
  if (categoriesQuery.data) lastRowsRef.current = categoriesQuery.data;
  const rows = categoriesQuery.data ?? lastRowsRef.current;
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Category | null>(null);
  const [rulesCategory, setRulesCategory] = useState<Category | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Category | null>(null);
  const [deletePending, setDeletePending] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    if (pendingSearch === normalizedSearch) return;
    const timeout = setTimeout(() => {
      void navigate({
        to: "/categories",
        search: (previous) => ({
          ...previous,
          search: pendingSearch === "" ? undefined : pendingSearch,
        }),
        replace: false,
      });
    }, 300);
    return () => clearTimeout(timeout);
  }, [pendingSearch, normalizedSearch, navigate]);

  useEffect(() => {
    setSearchInput((current) =>
      current.trim().slice(0, 100) === normalizedSearch
        ? current
        : (searchParam ?? ""),
    );
  }, [normalizedSearch, searchParam]);

  function clearSearch() {
    setSearchInput("");
    void navigate({
      to: "/categories",
      search: (previous) => ({ ...previous, search: undefined }),
      replace: false,
    });
  }

  function openCreate() {
    setEditing(null);
    setFormOpen(true);
  }

  function openEdit(category: Category) {
    setEditing(category);
    setFormOpen(true);
  }

  function openRules(category: Category) {
    setFormOpen(false);
    setEditing(null);
    setRulesCategory(category);
  }

  function openDelete(category: Category) {
    setDeleteTarget(category);
    setDeleteError(null);
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeletePending(true);
    setDeleteError(null);
    try {
      await deleteCategory(deleteTarget.id);
      await Promise.all(
        INVALIDATION_KEYS.map((queryKey) =>
          queryClient.invalidateQueries({ queryKey }),
        ),
      );
      setDeleteTarget(null);
      toast.success("Category deleted");
    } catch (error) {
      setDeleteError(
        error instanceof ApiError
          ? error.message
          : "Unable to delete category. Try again.",
      );
    } finally {
      setDeletePending(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Categories"
        description="Group transactions by income and expense categories."
        actions={
          <Button className="h-11 lg:h-9" onClick={openCreate}>
            <Plus aria-hidden="true" className="size-4" />
            Add category
          </Button>
        }
      />

      <Card>
        <CardHeader>
          <div className="flex flex-col gap-2">
            <Label htmlFor="categories-search">Filter categories</Label>
            <Input
              id="categories-search"
              type="search"
              maxLength={100}
              className="min-h-11 md:min-h-0 md:max-w-sm"
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
            />
          </div>
        </CardHeader>
        <CardContent>
          {rows === undefined ? (
            categoriesQuery.isError ? (
              <WidgetError
                message="Unable to load categories"
                onRetry={() => {
                  void categoriesQuery.refetch();
                }}
              />
            ) : (
              <div className="space-y-2" aria-busy="true">
                {Array.from({ length: 3 }, (_, index) => (
                  <Skeleton key={index} className="h-10 w-full" />
                ))}
              </div>
            )
          ) : (
            <div
              className="space-y-3"
              aria-busy={searchPending || categoriesQuery.isFetching}
            >
              {searchPending || categoriesQuery.isFetching ? (
                <p role="status" className="text-sm text-muted-foreground">
                  Updating results…
                </p>
              ) : null}
              {categoriesQuery.isError ? (
                <div className="flex flex-wrap items-center gap-2 text-sm text-negative">
                  <span>Unable to update categories</span>
                  <Button
                    type="button"
                    variant="outline"
                    className="h-11 md:h-7"
                    onClick={() => {
                      void categoriesQuery.refetch();
                    }}
                  >
                    Retry
                  </Button>
                </div>
              ) : null}
              {rows.length === 0 ? (
                searchPending || categoriesQuery.isFetching ? null : (
                  <div className="flex flex-col items-start gap-2">
                    <Tags
                      aria-hidden="true"
                      className="size-5 text-muted-foreground"
                    />
                    <p className="text-sm font-medium">
                      {normalizedSearch
                        ? "No categories match"
                        : "No categories yet"}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {normalizedSearch
                        ? "Try a different name or merchant rule."
                        : "Add your first category to group transactions."}
                    </p>
                    {normalizedSearch ? (
                      <Button
                        type="button"
                        variant="outline"
                        className="h-11 md:h-7"
                        onClick={clearSearch}
                      >
                        Clear search
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        variant="outline"
                        className="h-11 md:h-7"
                        aria-label="Add first category"
                        onClick={openCreate}
                      >
                        Add category
                      </Button>
                    )}
                  </div>
                )
              ) : isDesktop ? (
                <table className="w-full text-sm">
                  <caption className="sr-only">Categories</caption>
                  <thead>
                    <tr className="border-b text-left text-xs text-muted-foreground">
                      <th scope="col" className="py-2 pr-3 font-medium">
                        Category
                      </th>
                      <th scope="col" className="py-2 pr-3 font-medium">
                        Kind
                      </th>
                      <th scope="col" className="py-2 pr-3 font-medium">
                        Rules
                      </th>
                      <th
                        scope="col"
                        className="py-2 pl-3 text-right font-medium"
                      >
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((category) => (
                      <CategoryRow
                        key={category.id}
                        category={category}
                        isDesktop
                        onEdit={openEdit}
                        onDelete={openDelete}
                        onManageRules={openRules}
                      />
                    ))}
                  </tbody>
                </table>
              ) : (
                <ul className="space-y-3" aria-label="Categories">
                  {rows.map((category) => (
                    <CategoryRow
                      key={category.id}
                      category={category}
                      isDesktop={false}
                      onEdit={openEdit}
                      onDelete={openDelete}
                      onManageRules={openRules}
                    />
                  ))}
                </ul>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <CategoryForm
        open={formOpen}
        onOpenChange={(open) => {
          setFormOpen(open);
          if (!open) setEditing(null);
        }}
        category={editing}
        defaultKind="expense"
        onManageRules={openRules}
      />

      <MerchantRulesDialog
        open={rulesCategory !== null}
        onOpenChange={(open) => {
          if (!open) setRulesCategory(null);
        }}
        category={rulesCategory}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete category"
        description="This deletes the category. Existing transactions keep their history."
        confirmLabel="Delete"
        pending={deletePending}
        error={deleteError}
        onOpenChange={(open) => {
          if (!open) {
            setDeleteTarget(null);
            setDeleteError(null);
          }
        }}
        onConfirm={confirmDelete}
      />
    </div>
  );
}

export default CategoriesPage;
